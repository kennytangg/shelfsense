/** The staff sign-in for a ShelfSense running on this machine. */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

/** Fixed so the prototype is easy to test. Only used on loopback; hosted apps set their own. */
const LOCAL_OPERATOR = Object.freeze({
  username: "prototype",
  password: "project123",
});

export function ensureOperator(statePath, env) {
  const { OPERATOR_USERNAME: username, OPERATOR_PASSWORD: password } = env;
  if (username && password) return { username, password };
  if (username || password)
    throw new Error(
      "Set both OPERATOR_USERNAME and OPERATOR_PASSWORD, or neither to use the local prototype sign-in.",
    );
  // The same file holds the local database password, so existing keys are kept.
  const state = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, "utf8"))
    : {};
  const operator = { ...LOCAL_OPERATOR };
  writeFileSync(statePath, JSON.stringify({ ...state, operator }), {
    mode: 0o600,
  });
  chmodSync(statePath, 0o600);
  return operator;
}

export const signInMessage = ({ username, password }, env) =>
  env.OPERATOR_PASSWORD
    ? "Staff sign-in: the OPERATOR_USERNAME and OPERATOR_PASSWORD you configured."
    : `Staff sign-in:  username ${username}  password ${password}`;
