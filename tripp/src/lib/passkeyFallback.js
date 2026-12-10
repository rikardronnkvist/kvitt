// Tries each RP ID in order. Browsers prompt for one RP ID at a time, so a cancelled or
// empty prompt for the primary RP ID is followed by a prompt for each legacy RP ID.
export async function runWithRpIdFallback(rpIDs, attempt, shouldFallback) {
  let firstError;

  for (const rpID of rpIDs) {
    try {
      return await attempt(rpID);
    } catch (error) {
      if (!shouldFallback(error)) {
        throw error;
      }
      firstError ??= error;
    }
  }

  throw firstError;
}
