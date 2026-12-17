// The agent's tools for Podman Desktop, one subcommand each:
//
//   node "$MACARON_ENV/tools/src/cli.ts" <command> [options]
//   node "$MACARON_ENV/tools/src/cli.ts" <command> --help
//
// Exit status: 0 done, 1 failed, 2 wrong usage.
import compose from "./commands/compose.ts";
import contrast from "./commands/contrast.ts";
import screenshot from "./commands/screenshot.ts";
import { type Command, UsageError } from "./lib/command.ts";

const commands: Record<string, Command> = { compose, contrast, screenshot };

const list = Object.entries(commands)
  .map(([name, command]) => `  ${name.padEnd(12)} ${command.summary}`)
  .join("\n");
const [name, ...args] = process.argv.slice(2);

if (name === "--help") {
  console.log(`usage: cli.ts <command> [options]\n\n${list}`);
  process.exit(0);
}
const command = name === undefined ? undefined : commands[name];
if (command === undefined) {
  console.error(`${name === undefined ? "" : `unknown command: ${name}\n`}usage: cli.ts <command> [options]\n\n${list}`);
  process.exit(2);
}
if (args.includes("--help")) {
  console.log(`usage: cli.ts ${command.usage}`);
  process.exit(0);
}

let status = 0;
try {
  status = (await command.run(args)) ?? 0;
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\nusage: cli.ts ${command.usage}`);
    status = 2;
  } else {
    // The message alone: what failed, and what to do about it. DEBUG=1 for the stack and the cause.
    console.error(process.env.DEBUG ? error : `${name}: ${error instanceof Error ? error.message : String(error)}`);
    status = 1;
  }
}
// Playwright can keep handles open after disconnecting.
process.exit(status);
