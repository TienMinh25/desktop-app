import type { ShellDialect } from "../execution/shell-selector";

export interface LiteralWrite {
  path: string;
  content: string;
}

// v1 accepts only simple relative destinations; anything shell-significant, absolute or parent-relative is not counted.
function isValidPath(path: string): boolean {
  if (!/^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(path)) return false;
  if (path.endsWith("/") || path.includes("//")) return false;
  if (path.split("/").includes("..")) return false;
  return path !== "." && !path.endsWith("/.");
}

function isAsciiOnly(content: string): boolean {
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) > 127) return false;
  }
  return true;
}

function parseBashHeredoc(command: string): LiteralWrite | null {
  const lines = command.split("\n");
  const first = lines[0] ?? "";
  const m1 = first.match(/^cat[ \t]+>[ \t]*(\S+)[ \t]*<<[ \t]*'([A-Za-z0-9_]+)'[ \t]*$/);
  const m2 = first.match(/^cat[ \t]*<<[ \t]*'([A-Za-z0-9_]+)'[ \t]*>[ \t]*(\S+)[ \t]*$/);
  let path = "";
  let delimiter = "";
  if (m1) {
    [path = "", delimiter = ""] = m1.slice(1);
  } else if (m2) {
    [delimiter = "", path = ""] = m2.slice(1);
  } else {
    return null;
  }
  if (!isValidPath(path)) return null;
  const rest = lines.slice(1);
  const terminatorIndex = rest.findIndex((line) => line === delimiter);
  if (terminatorIndex === -1) return null;
  // The terminator line must be the final line of the command.
  if (terminatorIndex !== rest.length - 1) return null;
  const body = rest.slice(0, terminatorIndex);
  const content = body.length ? body.join("\n") + "\n" : "";
  return { path, content };
}

function parseBashEchoOrPrintf(command: string): LiteralWrite | null {
  if (command.includes("\n")) return null;

  const echo = command.match(/^echo[ \t]+'([^']*)'[ \t]*>[ \t]*(\S+)[ \t]*$/);
  if (echo) {
    const [text = "", path = ""] = echo.slice(1);
    if (!isValidPath(path) || text.includes("\\")) return null; // sh/dash echo interprets backslashes
    if (/^-[neE]*$/.test(text)) return null; // quoted builtin option
    return { path, content: text + "\n" };
  }

  const printfNewline = command.match(/^printf[ \t]+'%s\\n'[ \t]+'([^']*)'[ \t]*>[ \t]*(\S+)[ \t]*$/);
  if (printfNewline) {
    const [text = "", path = ""] = printfNewline.slice(1);
    if (!isValidPath(path)) return null;
    return { path, content: text + "\n" };
  }

  const printfPlain = command.match(/^printf[ \t]+'([^']*)'[ \t]*>[ \t]*(\S+)[ \t]*$/);
  if (printfPlain) {
    const [content = "", path = ""] = printfPlain.slice(1);
    if (!isValidPath(path)) return null;
    if (content.startsWith("-") || /[%\\]/.test(content)) return null; // option, format conversions, escapes
    return { path, content };
  }

  return null;
}

function parsePowerShellSetContentOrOutFile(command: string): LiteralWrite | null {
  if (command.includes("\n") && !/^@'/.test(command)) return null;

  const setContentPath = command.match(/^Set-Content[ \t]+-Path[ \t]+(\S+)[ \t]+-Value[ \t]+'([^']*)'[ \t]*$/i);
  const setContentBare = command.match(/^Set-Content[ \t]+(\S+)[ \t]+-Value[ \t]+'([^']*)'[ \t]*$/i);
  const setContent = setContentPath ?? setContentBare;
  if (setContent) {
    const [path = "", content = ""] = setContent.slice(1);
    if (!isValidPath(path) || !isAsciiOnly(content)) return null;
    return { path, content: content + "\n" };
  }

  const redirect = command.match(/^'([^']*)'[ \t]*>[ \t]*(\S+)[ \t]*$/);
  if (redirect) {
    const [content = "", path = ""] = redirect.slice(1);
    if (!isValidPath(path) || !isAsciiOnly(content)) return null;
    return { path, content: content + "\n" };
  }

  const hereString = command.match(/^@'\n([\s\S]*?)\n'@[ \t]*\|[ \t]*Set-Content[ \t]+(\S+)[ \t]*$/i);
  if (hereString) {
    const [content = "", path = ""] = hereString.slice(1);
    if (/(?:^|\n)'@/.test(content)) return null; // an earlier terminator: several here-strings
    if (!isValidPath(path) || !isAsciiOnly(content)) return null;
    return { path, content: content + "\n" };
  }

  return null;
}

export function planLiteralWrites(command: string, dialect: ShellDialect): LiteralWrite[] {
  // bash would read \r as part of the delimiter or path, so only PowerShell text is normalized.
  if (dialect === "bash" && command.includes("\r")) return [];
  const normalized = command.replace(/\r\n/g, "\n");
  if (/[\r\0]/.test(normalized)) return [];

  if (dialect === "bash") {
    const heredoc = parseBashHeredoc(normalized);
    if (heredoc) return [heredoc];
    const echoOrPrintf = parseBashEchoOrPrintf(normalized);
    if (echoOrPrintf) return [echoOrPrintf];
    return [];
  }

  if (dialect === "powershell") {
    const write = parsePowerShellSetContentOrOutFile(normalized);
    if (write) return [write];
    return [];
  }

  return [];
}

function bashHasRealRedirectionTarget(command: string): boolean {
  const regex = /(?<![&\d])(>{1,2})(?!&)\s*(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(command)) !== null) {
    const target = match[2];
    if (target && target.toLowerCase() !== "/dev/null") return true;
  }
  if (/\btee\b\s+(\S+)/.test(command)) return true;
  return false;
}

export function looksLikeFileWrite(command: string, dialect: ShellDialect): boolean {
  const normalized = command.replace(/\r\n/g, "\n");
  if (dialect === "bash") return bashHasRealRedirectionTarget(normalized);
  if (dialect === "powershell") {
    if (/\b(Set-Content|Out-File|Add-Content)\b/i.test(normalized)) return true;
    return bashHasRealRedirectionTarget(normalized);
  }
  return false;
}
