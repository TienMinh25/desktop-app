import { expect, it } from "bun:test";
import { classifyDialect, resolveShellInvocation } from "../../../src/harness/execution/shell-selector";
import { LocalExecutionEnvironment } from "../../../src/harness/execution/local-execution-environment";

it("classifies shell executables into literal-write dialects", () => {
  expect(classifyDialect("/bin/bash")).toBe("bash");
  expect(classifyDialect("/bin/zsh")).toBe("bash");
  expect(classifyDialect("/bin/sh")).toBe("bash");
  expect(classifyDialect("C:/Program Files/Git/bin/bash.exe")).toBe("bash");
  expect(classifyDialect("C:/Program Files/PowerShell/7/pwsh.exe")).toBe("powershell");
  expect(classifyDialect("powershell.exe")).toBe("powershell");
  expect(classifyDialect("C:/Windows/System32/cmd.exe")).toBe("unknown");
  expect(classifyDialect("/usr/bin/fish")).toBe("unknown");
});

it("reports the dialect of the shell runCommand would use", () => {
  const environment = new LocalExecutionEnvironment(process.cwd());
  const expected = classifyDialect(resolveShellInvocation("", process.platform, process.env).executable);
  expect(environment.shellDialect()).toBe(expected);
});
