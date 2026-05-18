const REQUIRED_STARTUP_ENV = [
  ['SUPABASE_URL'],
  ['SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
  ['JWT_ACCESS_SECRET', 'JWT_SECRET'],
  ['JWT_REFRESH_SECRET', 'JWT_SECRET'],
  ['CHECKOUT_BASE_URL'],
  ['ADMIN_SECRET']
];

function readEnv(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function readAnyEnv(names) {
  for (const name of names) {
    const value = readEnv(name);
    if (value) return value;
  }

  return '';
}

function getMissingRequiredEnv(names = REQUIRED_STARTUP_ENV) {
  return names
    .filter((group) => !readAnyEnv(group))
    .map((group) => group.join(' or '));
}

function buildMissingEnvMessage(missingEnv) {
  return [
    'Missing required environment variables:',
    missingEnv.join(', '),
    'Copy .env.example to .env and provide real values before starting the API.'
  ].join(' ');
}

function validateStartupConfig() {
  const missingEnv = getMissingRequiredEnv();

  if (missingEnv.length === 0) return;

  const error = new Error(buildMissingEnvMessage(missingEnv));
  error.code = 'CONFIG_VALIDATION_ERROR';
  error.missingEnv = missingEnv;
  throw error;
}

module.exports = {
  REQUIRED_STARTUP_ENV,
  readEnv,
  readAnyEnv,
  getMissingRequiredEnv,
  buildMissingEnvMessage,
  validateStartupConfig
};
