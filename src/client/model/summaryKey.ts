/**
 * The key PsyNeuLink uses for a component inside its json_summary.
 *
 * PsyNeuLink turns names into valid Python identifiers there (parse_valid_identifier in
 * psyneulink/core/globals/utilities.py): every character other than a letter, digit or "_"
 * becomes "_", and a name that doesn't start with a letter or "_" gets a leading "_".
 * So "COLORS HIDDEN" is stored as "COLORS_HIDDEN" and "ProcessingMechanism-0" as
 * "ProcessingMechanism_0", while the summaries themselves are keyed by the original name:
 * summaries["COLORS HIDDEN"]["COLORS_HIDDEN"].
 */
export function summaryKey(name: string): string {
    return name.replace(/^([^a-zA-Z_])/, '_$1').replace(/[^a-zA-Z0-9_]/g, '_');
}
