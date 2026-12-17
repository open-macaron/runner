// What every subcommand of cli.ts provides.
export interface Command {
  // One line, for the list of commands.
  summary: string;
  // Synopsis and options, printed after "usage: cli.ts " on --help and on a UsageError.
  usage: string;
  // Prints what it saved or measured on stdout. Throws UsageError for wrong options (exit 2), anything else to fail
  // (exit 1). Returns 1 instead of throwing when it still printed something useful, such as the rows it could measure.
  run(args: string[]): Promise<number | void>;
}

export class UsageError extends Error {}
