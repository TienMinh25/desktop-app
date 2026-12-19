import { expect, it } from "bun:test";
import { planLiteralWrites, looksLikeFileWrite } from "../../../src/harness/tools/literal-write-planner";

it("parses bash heredoc writes (both orderings)", () => {
  expect(planLiteralWrites("cat > f.txt <<'EOF'\nhello\nEOF", "bash")).toEqual([
    { path: "f.txt", content: "hello\n" },
  ]);
  expect(planLiteralWrites("cat <<'EOF' > f.txt\nhello\nEOF", "bash")).toEqual([
    { path: "f.txt", content: "hello\n" },
  ]);
});

it("parses bash echo/printf writes", () => {
  expect(planLiteralWrites("echo 'hi' > f.txt", "bash")).toEqual([{ path: "f.txt", content: "hi\n" }]);
  expect(planLiteralWrites("printf '%s\\n' 'hi' > f.txt", "bash")).toEqual([
    { path: "f.txt", content: "hi\n" },
  ]);
  expect(planLiteralWrites("printf 'hi' > f.txt", "bash")).toEqual([{ path: "f.txt", content: "hi" }]);
});

it("parses PowerShell Set-Content, redirect, and here-string writes (D7)", () => {
  expect(planLiteralWrites("Set-Content -Path f.txt -Value 'hi'", "powershell")).toEqual([
    { path: "f.txt", content: "hi\n" },
  ]);
  expect(planLiteralWrites("'hi' > f.txt", "powershell")).toEqual([{ path: "f.txt", content: "hi\n" }]);
  expect(planLiteralWrites("@'\nhi\n'@ | Set-Content f.txt", "powershell")).toEqual([
    { path: "f.txt", content: "hi\n" },
  ]);
  expect(planLiteralWrites('"hi $x" > f.txt', "powershell")).toEqual([]);
});

it("rejects command chains even with coincidentally-equal final content (D2)", () => {
  expect(planLiteralWrites("echo 'hi' > f.txt && echo 'bye' > f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("echo 'hi' > f.txt && echo 'hi' > f.txt", "bash")).toEqual([]);
});

it("rejects append, expansion, flags, conversions, and risky PowerShell forms (D2)", () => {
  expect(planLiteralWrites("echo 'hi' >> f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites('echo "hi $x" > f.txt', "bash")).toEqual([]);
  expect(planLiteralWrites('echo "hi `date`" > f.txt', "bash")).toEqual([]);
  expect(planLiteralWrites("echo -e 'hi' > f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("printf '%s %d' a 1 > f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("Set-Content -Path f.txt -Value 'hi' -Append", "powershell")).toEqual([]);
  expect(planLiteralWrites("Set-Content -Path f.txt -Value @('a','b')", "powershell")).toEqual([]);
  expect(planLiteralWrites("Set-Content -Path f.txt -Encoding Unicode -Value 'hi'", "powershell")).toEqual([]);
  expect(planLiteralWrites('"hi" | Out-File f.txt -NoNewline', "powershell")).toEqual([]);
});

it("returns [] for unsupported or unknown dialects", () => {
  expect(planLiteralWrites("echo 'hi' > f.txt", "unknown")).toEqual([]);
  expect(planLiteralWrites("not a real command", "bash")).toEqual([]);
  expect(planLiteralWrites("not a real command", "powershell")).toEqual([]);
});

it("returns [] for paths starting with ~, glob paths, and empty paths", () => {
  expect(planLiteralWrites("echo 'hi' > ~/f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("echo 'hi' > *.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("echo 'hi' > ", "bash")).toEqual([]);
});

it("returns [] for a heredoc with a missing terminator line", () => {
  expect(planLiteralWrites("cat > f.txt <<'EOF'\nhello\nnot-the-terminator", "bash")).toEqual([]);
});

it("treats CRLF per dialect: bash rejects it, PowerShell normalizes it", () => {
  expect(planLiteralWrites("cat > f.txt <<'EOF'\r\nhello\r\nEOF", "bash")).toEqual([]);
  expect(planLiteralWrites("@'\r\nhi\r\n'@ | Set-Content f.txt", "powershell")).toEqual([
    { path: "f.txt", content: "hi\n" },
  ]);
});

it("allows literal $HOME inside a single-quoted heredoc delimiter but rejects an unquoted delimiter", () => {
  expect(planLiteralWrites("cat > f.txt <<'EOF'\n$HOME\nEOF", "bash")).toEqual([
    { path: "f.txt", content: "$HOME\n" },
  ]);
  expect(planLiteralWrites("cat > f.txt <<EOF\n$HOME\nEOF", "bash")).toEqual([]);
});

it("detects write-looking commands via looksLikeFileWrite", () => {
  expect(looksLikeFileWrite("echo 'hi' > f.txt && echo 'bye' > f.txt", "bash")).toBe(true);
  expect(looksLikeFileWrite("ls -la", "bash")).toBe(false);
  expect(looksLikeFileWrite("npm test > /dev/null 2>&1", "bash")).toBe(false);
  expect(looksLikeFileWrite("echo x >&2", "bash")).toBe(false);
  expect(looksLikeFileWrite("git diff > out.patch", "bash")).toBe(true);
  expect(looksLikeFileWrite("Add-Content f.txt -Value 'x'", "powershell")).toBe(true);
  expect(looksLikeFileWrite("Get-ChildItem", "powershell")).toBe(false);
});

it("rejects shapes whose written bytes are not the literal", () => {
  expect(planLiteralWrites("echo 'a\\nb' > f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("printf 'a\\nb' > f.txt", "bash")).toEqual([]);
  expect(planLiteralWrites("echo 'hi' > \"f.txt\"", "bash")).toEqual([]);
  expect(planLiteralWrites("cat > f.txt <<'EOF'\nhello\n EOF", "bash")).toEqual([]);
  expect(planLiteralWrites("cat > f.txt <<'EOF'\nEOF", "bash")).toEqual([{ path: "f.txt", content: "" }]);
});

it("keeps non-ASCII literals in bash but rejects them in PowerShell (D7)", () => {
  expect(planLiteralWrites("echo 'xin chào' > f.txt", "bash")).toEqual([{ path: "f.txt", content: "xin chào\n" }]);
  expect(planLiteralWrites("Set-Content -Path f.txt -Value 'xin chào'", "powershell")).toEqual([]);
});

it("rejects compact shell operators and extra destinations (D2)", () => {
  for (const command of [
    "echo 'hi' >>f", "echo 'hi' >f>g", "echo 'hi' >f;true", "echo 'hi' >f&&true",
    "echo 'hi' >f|cat", "echo 'hi' >&2", "echo 'hi' >f<input", "printf 'hi' >>f",
    "cat <<'EOF' >>f\nhi\nEOF", "cat >f>g <<'EOF'\nhi\nEOF",
  ]) {
    expect(planLiteralWrites(command, "bash")).toEqual([]);
  }
});

it("rejects quoted builtin options and ambiguous printf formats", () => {
  for (const option of ["-", "-n", "-e", "-E", "-ne", "-nn"]) {
    expect(planLiteralWrites(`echo '${option}' > f`, "bash")).toEqual([]);
  }
  for (const format of ["--", "-v", "-x", "%%", "a\\nb"]) {
    expect(planLiteralWrites(`printf '${format}' > f`, "bash")).toEqual([]);
  }
  expect(planLiteralWrites("printf '%s\\n' '-n' > f", "bash")).toEqual([{ path: "f", content: "-n\n" }]);
});

it("rejects ambiguous paths and non-shell whitespace", () => {
  for (const path of ["a\\b", "{a,b}", "#file", "../f", "/tmp/f", "/dev/stdout", "/dev/null", "-f"]) {
    expect(planLiteralWrites(`echo 'hi' > ${path}`, "bash")).toEqual([]);
  }
  for (const command of ["echo\u00a0'hi' > f", "echo 'hi'\r> f", "echo 'hi' > f\r", "echo 'a\0b' > f"]) {
    expect(planLiteralWrites(command, "bash")).toEqual([]);
  }
  expect(planLiteralWrites("echo 'hi' > ./src/a-b.ts", "bash")).toEqual([{ path: "./src/a-b.ts", content: "hi\n" }]);
});

it("rejects PowerShell path syntax and multiple here-strings (D2)", () => {
  for (const command of [
    "'hi' >>f", "Set-Content -Path f,g -Value 'hi'", "Set-Content -Path Env:FOO -Value 'hi'",
    "Set-Content -Path -Force -Value 'hi'", "Set-Content -Path [ab].txt -Value 'hi'",
    "@'\none\n'@ | Set-Content a\n@'\ntwo\n'@ | Set-Content b",
    "@'\nhi\n'@\n| Set-Content f",
  ]) {
    expect(planLiteralWrites(command, "powershell")).toEqual([]);
  }
});

it("preserves heredoc tabs and rejects indented or extra syntax", () => {
  expect(planLiteralWrites("cat > f <<'EOF'\n\thi\nEOF", "bash")).toEqual([{ path: "f", content: "\thi\n" }]);
  expect(planLiteralWrites("cat > f <<'EOF'\nhi\n\tEOF", "bash")).toEqual([]);
  expect(planLiteralWrites("cat > f <<'EOF' extra\nhi\nEOF", "bash")).toEqual([]);
  expect(planLiteralWrites("cat > f <<'EOF'\nhi\nEOF\ntrue", "bash")).toEqual([]);
});
