import { createHash } from "node:crypto";
import { badRequest, serviceUnavailable } from "./errors";

export async function rejectCompromisedPassword(password: string) {
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  let matches: string;
  try {
    const response = await fetch("https://api.pwnedpasswords.com/range/" + prefix, {
      headers: { "Add-Padding": "true" },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error("Password check failed");
    matches = await response.text();
  } catch {
    throw serviceUnavailable("Password safety check is temporarily unavailable. Please try again shortly.");
  }

  const compromised = matches.split("\n").some((line) => {
    const [match, count] = line.trim().split(":");
    return match === suffix && Number(count) > 0;
  });
  if (compromised) throw badRequest("This password appeared in a data breach. Choose a different password.");
}
