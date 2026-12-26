export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function getJwtAccessSecret(): string {
  return getRequiredEnv('JWT_ACCESS_SECRET');
}

export function getJwtRefreshSecret(): string {
  return getRequiredEnv('JWT_REFRESH_SECRET');
}

export function validateStartupEnv(): void {
  getJwtAccessSecret();
  getJwtRefreshSecret();
}
