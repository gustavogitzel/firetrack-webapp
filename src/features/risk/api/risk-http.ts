import axios from 'axios';
import type { ZodType } from 'zod';
import { apiClient } from '@/core/lib/api-client';
import { riskErrorSchema, riskRunSchema, riskStatusSchema } from '../schemas/risk.schema';

const messages = {
  unavailable: 'Previsão indisponível.',
  'not-found': 'Emissão histórica indisponível.',
  'invalid-request': 'Consulta de risco inválida.',
  'invalid-response': 'A resposta da previsão é inconsistente.',
  network: 'Falha de conexão ao consultar a previsão.',
  server: 'Falha ao consultar a previsão.',
  'head-changed': 'A emissão mudou durante a consulta.',
} as const;

const unavailableReasons: Record<string, string> = {
  deployment_unconfigured: 'A leitura pública ainda não foi configurada.',
  no_operational_publication: 'Não há uma publicação operacional.',
  publication_incomplete: 'A publicação está incompleta.',
  profile_inactive: 'O perfil de previsão está inativo.',
  profile_changed: 'O perfil de previsão mudou.',
  release_withdrawn: 'A publicação foi retirada.',
  model_not_approved: 'O modelo não está aprovado para publicação.',
  qualification_invalid: 'A qualificação da publicação perdeu a validade.',
  forecast_expired: 'A emissão expirou.',
  response_too_large: 'A célula excede o limite de leitura.',
};

export class RiskReadError extends Error {
  readonly kind: keyof typeof messages;
  readonly code: string;
  readonly status?: number;
  readonly nextExpectedUpdate?: string;

  constructor(kind: keyof typeof messages, code: string, status?: number, nextExpectedUpdate?: string) {
    super(kind === 'unavailable' && Object.hasOwn(unavailableReasons, code)
      ? `${messages[kind]} ${unavailableReasons[code]}` : messages[kind]);
    this.name = 'RiskReadError';
    this.kind = kind;
    this.code = code;
    this.status = status;
    this.nextExpectedUpdate = nextExpectedUpdate;
  }
}

export function invalidResponse() {
  return new RiskReadError('invalid-response', 'invalid_response');
}

export function validateRunId(runId: string) {
  if (typeof runId !== 'string' || !/^[a-f0-9]{64}$/.test(runId)) {
    throw new RiskReadError('invalid-request', 'invalid_contract');
  }
}

export async function readRiskResponse<T>(
  path: string, schema: ZodType<T>, signal?: AbortSignal,
  params?: Record<string, string | number | undefined>, contentType = 'application/json',
): Promise<T> {
  signal?.throwIfAborted();
  let response;
  try {
    response = await apiClient.get<unknown>('/api/v1/risk/' + path, {
      params, signal, validateStatus: () => true,
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (axios.isCancel(error)) throw error;
    throw new RiskReadError('network', 'network_error');
  }
  signal?.throwIfAborted();
  if (response.status !== 200) {
    const details = riskErrorSchema.safeParse(response.data).data?.error;
    const kind = response.status === 503 ? 'unavailable'
      : response.status === 404 ? 'not-found'
      : response.status === 422 ? 'invalid-request' : 'server';
    throw new RiskReadError(kind, details?.code ?? 'unexpected_status', response.status, details?.next_expected_update);
  }
  const mediaType = String(response.headers['content-type']).split(';')[0].trim().toLowerCase();
  const cache = String(response.headers['cache-control']).toLowerCase().split(',').map(part => part.trim());
  if (mediaType !== contentType || !cache.includes('no-store')) throw invalidResponse();
  const parsed = schema.safeParse(response.data);
  if (!parsed.success) throw invalidResponse();
  return parsed.data;
}

export function readRiskStatus(signal?: AbortSignal) {
  return readRiskResponse('status', riskStatusSchema, signal);
}

export async function readRiskRun(runId: string, signal?: AbortSignal) {
  validateRunId(runId);
  const run = await readRiskResponse('runs/' + runId, riskRunSchema, signal);
  signal?.throwIfAborted();
  if (run.run_id !== runId) throw invalidResponse();
  return run;
}
