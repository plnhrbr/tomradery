#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { type CodeList, decide, parseCodeList } from "./index.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function options() {
  try {
    const { codes, model } = parseArgs({ options: { codes: { type: "string" }, model: { type: "string" } } }).values;
    if (codes && model) return { codes, model };
  } catch {
    // The parser's message quotes the arguments, which may hold the text by mistake.
  }
  return fail("usage: tomradery-decide --codes <file> --model <name> < text");
}

function readCodes(file: string): CodeList {
  try {
    return parseCodeList(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    return fail(`cannot use the code list: ${error instanceof Error ? error.message : error}`);
  }
}

const { codes: file, model } = options();
const codes = readCodes(file);
const { code, reason, detail } = await decide({ text: await text(process.stdin), codes, model });
if (reason) console.error(detail ? `${reason}: ${detail}` : reason);
console.log(code);
