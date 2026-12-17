/** Values shared between global setup and the test workers through the environment. */
export const ENV = {
  baseUrl: "E2E_BASE_URL",
  databaseUrl: "E2E_DATABASE_URL",
  gateUrl: "E2E_GATE_URL",
  operatorUser: "E2E_OPERATOR_USERNAME",
  operatorPassword: "E2E_OPERATOR_PASSWORD",
} as const;

export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set. Run the suite with "npm run test:e2e" so global setup can start the server.`,
    );
  }
  return value;
}

export function basicAuth(username: string, password: string): string {
  return "Basic " + Buffer.from(`${username}:${password}`).toString("base64");
}

/** Headers that sign a request in to the test servers. */
export const staffHeaders = () => ({
  Authorization: basicAuth(
    requiredEnv(ENV.operatorUser),
    requiredEnv(ENV.operatorPassword),
  ),
});
