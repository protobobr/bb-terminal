// What: unit tests for src/paths.ts. Run with `npm test` (node --test).
import assert from "node:assert/strict";
import { test } from "node:test";
import { folderName, parseOsc7, shortenHome } from "./paths.ts";

test("parseOsc7 reads the path and ignores the host", () => {
  assert.equal(parseOsc7("file://kitchen/home/mikhail/src"), "/home/mikhail/src");
  assert.equal(parseOsc7("file:///tmp/"), "/tmp");
  assert.equal(parseOsc7("file://h/"), "/");
});

test("parseOsc7 decodes percent escapes and survives bad ones", () => {
  assert.equal(parseOsc7("file://h/home/a/My%20Docs"), "/home/a/My Docs");
  assert.equal(parseOsc7("file://h/home/a/100%"), "/home/a/100%");
});

test("parseOsc7 rejects non-file payloads", () => {
  assert.equal(parseOsc7("https://example.com/x"), null);
  assert.equal(parseOsc7(""), null);
});

test("shortenHome and folderName", () => {
  assert.equal(shortenHome("/home/mikhail"), "~");
  assert.equal(shortenHome("/home/mikhail/Development/x"), "~/Development/x");
  assert.equal(shortenHome("/Users/m/x"), "~/x");
  assert.equal(shortenHome("/root"), "~");
  assert.equal(shortenHome("/etc/nginx"), "/etc/nginx");
  assert.equal(folderName("/home/mikhail"), "~");
  assert.equal(folderName("/home/mikhail/Development/bb-terminal"), "bb-terminal");
  assert.equal(folderName("/"), "/");
});
