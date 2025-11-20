export function defineConfig(cfg: any) {
  return cfg;
}

export function env(key: string) {
  // basic env accessor — change to throw if you prefer required vars
  return process.env[key] ?? "";
}
