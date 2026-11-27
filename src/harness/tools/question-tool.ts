import type { HarnessTool } from "../agent/tool-registry";
import type { UserQuestion } from "../interaction/question-manager";
import { definition, objectArgs, stringArg } from "./tool-utils";

export const questionTool: HarnessTool = {
  definition: definition(
    "question",
    "Ask the user for missing information or a decision needed to continue. Optional choices are suggestions; the user may enter a different answer. Wait for the reply before continuing.",
    {
      // The UI shows the first line of prompt and of each choice as a title and the rest as a description
      prompt: {
        type: "string",
        description: "Two parts separated by a newline. Line 1: a short title (2 to 6 words). Line 2 onwards, required: the full question and why it matters.",
      },
      choices: {
        type: "array",
        items: { type: "string" },
        description: "Optional suggestions; the user can still enter a different answer. Each choice: first line a short label, add \"(Recommended)\" to the one you suggest, second line one sentence on its trade-off.",
      },
    },
    ["prompt"],
  ),
  async prepare(value) {
    const args = objectArgs(value);
    const prompt = stringArg(args, "prompt").trim();
    if (!prompt) throw new Error("prompt must be a non-empty string");
    if (prompt.length > 2000) throw new Error("prompt must be at most 2,000 characters");
    let choices: string[] | undefined;
    if (args.choices !== undefined) {
      if (
        !Array.isArray(args.choices) ||
        args.choices.length > 8 ||
        args.choices.some(
          (choice) => typeof choice !== "string" || !choice.trim() || choice.length > 200,
        )
      ) {
        throw new Error("choices must contain up to 8 non-empty strings of at most 200 characters");
      }
      choices = args.choices;
    }
    const question: Omit<UserQuestion, "requestId" | "sessionId"> = {
      prompt,
      ...(choices ? { choices } : {}),
    };
    return { permissionRequests: [], data: question };
  },
  execute(_value, context, prepared) {
    const question = prepared as Omit<UserQuestion, "requestId" | "sessionId">;
    return context.askUser(question);
  },
};
