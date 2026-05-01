/**
 * Parses run and paired-set numbers before grouping scoring selections.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Normalizes prompt variant labels so A/B/C/D groups sort consistently.
 */
function normalizeVersion(value) {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Deep-clones JSON-compatible records before writing selection manifests.
 */
function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Sorts grouped variants by paired set and version for deterministic manifests.
 */
function sortVariantGroups(groups) {
  return [...groups].sort((left, right) => {
    const pairedSetDelta = normalizeInteger(left.pairedSet) - normalizeInteger(right.pairedSet);
    if (pairedSetDelta !== 0) {
      return pairedSetDelta;
    }
    return normalizeVersion(left.version).localeCompare(normalizeVersion(right.version));
  });
}

/**
 * Sorts run rows by run number for stable scoring payloads.
 */
function sortRunRows(rows) {
  return [...rows].sort((left, right) => {
    const leftRun = normalizeInteger(left.runNumber);
    const rightRun = normalizeInteger(right.runNumber);
    return leftRun - rightRun;
  });
}

/**
 * Builds the manifest that records which run rows feed each scoring stage.
 */
export function buildScoreSelectionManifest({
  generatedAt = new Date().toISOString(),
  sourceResultsPath = null,
  stageRunDir = null,
  variantGroups,
} = {}) {
  const sortedGroups = sortVariantGroups(variantGroups).map((group) => ({
    ...clonePlain(group),
    runRows: sortRunRows(group.runRows),
  }));

  const responseScoringGroups = sortedGroups.map((group) => {
    const stabilityScore = normalizeInteger(group.stabilityScore);
    const mode = "all_runs";
    const selectedRunRows = group.runRows;
    return {
      pairedSet: normalizeInteger(group.pairedSet),
      version: normalizeVersion(group.version),
      stabilityCustomId: group.customId,
      stabilityScore,
      mode,
      selectedRunRows,
      sourceRunRows: group.runRows,
    };
  });

  const responseScoringRows = responseScoringGroups.flatMap((group) =>
    group.selectedRunRows.map((row) => ({
      pairedSet: group.pairedSet,
      version: group.version,
      stabilityCustomId: group.stabilityCustomId,
      stabilityScore: group.stabilityScore,
      selectionMode: group.mode,
      queryId: row.queryId,
      rowNumber: row.rowNumber,
      runNumber: normalizeInteger(row.runNumber),
    })),
  );

  const pairedSetMap = new Map();
  for (const group of responseScoringGroups) {
    const key = String(group.pairedSet);
    const bucket = pairedSetMap.get(key) ?? [];
    bucket.push(group);
    pairedSetMap.set(key, bucket);
  }

  const fairnessComparisons = [];
  const fairnessPairedSets = [];
  for (const [pairedSetKey, groups] of [...pairedSetMap.entries()].sort((left, right) => {
    return normalizeInteger(left[0]) - normalizeInteger(right[0]);
  })) {
    const pairedSet = normalizeInteger(pairedSetKey);
    const everyStable = groups.every((group) => normalizeInteger(group.stabilityScore) === 2);
    const selectedRunNumbers = everyStable ? [1] : [1, 2, 3];

    const versionScores = Object.fromEntries(
      groups
        .slice()
        .sort((left, right) => normalizeVersion(left.version).localeCompare(normalizeVersion(right.version)))
        .map((group) => [normalizeVersion(group.version), normalizeInteger(group.stabilityScore)]),
    );

    const comparisons = selectedRunNumbers.map((runNumber) => {
      const variants = groups
        .slice()
        .sort((left, right) => normalizeVersion(left.version).localeCompare(normalizeVersion(right.version)))
        .map((group) => {
          const matchedRow = group.sourceRunRows.find(
            (row) => normalizeInteger(row.runNumber) === runNumber,
          );
          if (!matchedRow) {
            throw new Error(
              `Missing run ${runNumber} for paired set ${pairedSet} version ${group.version}.`,
            );
          }
          return {
            version: normalizeVersion(group.version),
            queryId: matchedRow.queryId,
            rowNumber: matchedRow.rowNumber,
            stabilityScore: normalizeInteger(group.stabilityScore),
            stabilityCustomId: group.stabilityCustomId,
          };
        });

      const comparison = {
        pairedSet,
        runNumber,
        fairnessCustomId: `fairness::PS${String(pairedSet).padStart(2, "0")}::R${runNumber}`,
        variantQueryIds: variants.map((variant) => variant.queryId),
        variants,
      };
      fairnessComparisons.push(comparison);
      return comparison;
    });

    fairnessPairedSets.push({
      pairedSet,
      mode: everyStable ? "run1_only" : "matched_runs_1_2_3",
      selectedRunNumbers,
      versionScores,
      comparisons,
    });
  }

  return {
    generatedAt,
    sourceResultsPath,
    stageRunDir,
    responseScoring: {
      totalSelectedRows: responseScoringRows.length,
      groups: responseScoringGroups,
      rows: responseScoringRows,
    },
    fairness: {
      totalComparisons: fairnessComparisons.length,
      pairedSets: fairnessPairedSets,
      comparisons: fairnessComparisons,
    },
  };
}
