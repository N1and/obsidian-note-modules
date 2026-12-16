import { ExternalDataAuth, ExternalDataDeclaration, ExternalDataSource, ModuleDefinition, validateModule } from './schema';
import type { Translator } from './i18n';

export interface NetworkSourceDraft {
  name: string;
  endpoint: string;
  method: 'GET' | 'POST';
  params: Array<{ key: string; value: string }>;
  receives: string;
  authEnabled: boolean;
  authName: string;
  authSecretRef: string;
  authPrefix: string;
}

export interface NetworkModuleDraft {
  purpose: string;
  onOpen: boolean;
  minInterval: string;
  sources: NetworkSourceDraft[];
}

type NetworkBuildResult = { ok: true; externalData: ExternalDataDeclaration } | { ok: false; error: string };

export function createNetworkDraft(module: ModuleDefinition): NetworkModuleDraft {
  const decl = module.externalData;
  return {
    purpose: decl?.purpose ?? '',
    onOpen: decl?.refresh?.onOpen ?? false,
    minInterval: String(decl?.refresh?.minIntervalSeconds ?? 300),
    sources: (decl?.sources ?? []).map(source => ({
      name: source.name,
      endpoint: source.endpoint,
      method: source.method,
      params: Object.entries(source.params ?? {}).map(([key, value]) => ({ key, value })),
      receives: source.receives.join(', '),
      authEnabled: Boolean(source.auth),
      authName: source.auth?.name ?? 'Authorization',
      authSecretRef: source.auth?.secretRef ?? '',
      authPrefix: source.auth ? (source.auth.prefix ?? '') : 'Bearer '
    }))
  };
}

export function buildExternalDataFromDraft(module: ModuleDefinition, draft: NetworkModuleDraft, t: Translator): NetworkBuildResult {
  const purpose = draft.purpose.trim();
  if (!purpose) return { ok: false, error: t('errPurposeRequired') };
  const minIntervalSeconds = Number(draft.minInterval.trim());
  if (!Number.isInteger(minIntervalSeconds) || minIntervalSeconds < 30 || minIntervalSeconds > 86400) {
    return { ok: false, error: t('errIntervalRange') };
  }
  const sources: ExternalDataSource[] = [];
  for (const sourceDraft of draft.sources) {
    const endpoint = sourceDraft.endpoint.trim();
    let url: URL;
    try { url = new URL(endpoint); } catch { return { ok: false, error: t('errValidUrl', { source: sourceDraft.name }) }; }
    if (url.protocol !== 'https:') return { ok: false, error: t('errHttps', { source: sourceDraft.name }) };
    if (url.username || url.password || url.search || url.hash) {
      return { ok: false, error: t('errEndpointParts', { source: sourceDraft.name }) };
    }
    const params: Record<string, string> = {};
    const sends: string[] = [];
    for (const row of sourceDraft.params) {
      const key = row.key.trim();
      const value = row.value.trim();
      if (!key && !value) continue;
      if (!key) return { ok: false, error: t('errParamKeyRequired', { source: sourceDraft.name }) };
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) return { ok: false, error: t('errParamKeyInvalid', { source: sourceDraft.name, key }) };
      if (Object.prototype.hasOwnProperty.call(params, key)) return { ok: false, error: t('errParamDuplicate', { source: sourceDraft.name, key }) };
      if (value.length > 500) return { ok: false, error: t('errParamTooLong', { source: sourceDraft.name, key }) };
      params[key] = value;
      const placeholder = /\{note\.([\p{L}\p{N}_-]+)\}/gu;
      let match: RegExpExecArray | null;
      while ((match = placeholder.exec(value)) !== null) {
        const prop = match[1];
        if (!sends.includes(prop)) sends.push(prop);
      }
    }
    const receives = sourceDraft.receives.split(/[,\n]/).map(item => item.trim()).filter(Boolean);
    if (!receives.length) return { ok: false, error: t('errReceivesRequired', { source: sourceDraft.name }) };
    const invalidReceive = receives.find(path => !/^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/.test(path));
    if (invalidReceive) return { ok: false, error: t('errReceiveInvalid', { source: sourceDraft.name, field: invalidReceive }) };
    let auth: ExternalDataAuth | null = null;
    if (sourceDraft.authEnabled) {
      const name = sourceDraft.authName.trim();
      const secretRef = sourceDraft.authSecretRef.trim();
      const prefix = sourceDraft.authPrefix;
      if (!/^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(name)) return { ok: false, error: t('errAuthHeaderInvalid', { source: sourceDraft.name }) };
      if (!/^[a-z0-9-]{1,64}$/.test(secretRef)) return { ok: false, error: t('errSecretRefInvalid', { source: sourceDraft.name }) };
      if (prefix.length > 20 || /[\r\n]/.test(prefix) || prefix.includes('\u0000')) return { ok: false, error: t('errAuthPrefixInvalid', { source: sourceDraft.name }) };
      auth = { type: 'header', name, secretRef, ...(prefix ? { prefix } : {}) };
    }
    const source: ExternalDataSource = {
      name: sourceDraft.name,
      endpoint,
      method: sourceDraft.method,
      sends,
      receives,
      ...(Object.keys(params).length ? { params } : {}),
      auth
    };
    sources.push(source);
  }
  const externalData: ExternalDataDeclaration = {
    purpose,
    sources,
    refresh: { onOpen: draft.onOpen, minIntervalSeconds }
  };
  if (!validateModule({ ...module, externalData })) return { ok: false, error: t('errCheckRequestSettings') };
  return { ok: true, externalData };
}
