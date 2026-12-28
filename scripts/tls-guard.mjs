/**
 * TLS safety preflight for launching real model subprocesses.
 *
 * Project code must never disable Node TLS verification. If the launching
 * environment sets NODE_TLS_REJECT_UNAUTHORIZED to an insecure value, callers
 * refuse to run rather than silently inheriting an unsafe setting or mutating
 * the global/host environment. For corporate proxy certificates, configure a
 * trusted CA through NODE_EXTRA_CA_CERTS.
 */
import { existsSync } from 'node:fs';

const INSECURE_VALUES = new Set(['0', 'false', 'no', 'off']);

export function isInsecureTls(env = process.env) {
  const raw = env.NODE_TLS_REJECT_UNAUTHORIZED;
  return typeof raw === 'string' && INSECURE_VALUES.has(raw.trim().toLowerCase());
}

export function tlsEnvironmentSummary(env = process.env) {
  return {
    tlsVerificationDisabled: isInsecureTls(env),
    extraCaCertsConfigured: Boolean(env.NODE_EXTRA_CA_CERTS),
    extraCaCertsExists: env.NODE_EXTRA_CA_CERTS ? existsSync(env.NODE_EXTRA_CA_CERTS) : false,
  };
}

export function assertSafeTls(env = process.env) {
  if (isInsecureTls(env)) {
    throw new Error(
      'Unsafe TLS configuration: NODE_TLS_REJECT_UNAUTHORIZED disables certificate verification. ' +
      'Refusing to launch a model subprocess. Unset NODE_TLS_REJECT_UNAUTHORIZED in the launching ' +
      'environment (or host process) and configure a trusted CA via NODE_EXTRA_CA_CERTS for proxy ' +
      'certificates. This runner does not modify global or host configuration.',
    );
  }
  if (env.NODE_EXTRA_CA_CERTS && !existsSync(env.NODE_EXTRA_CA_CERTS)) {
    throw new Error('NODE_EXTRA_CA_CERTS points to a missing CA bundle; configure a valid trusted CA file.');
  }
  return tlsEnvironmentSummary(env);
}
