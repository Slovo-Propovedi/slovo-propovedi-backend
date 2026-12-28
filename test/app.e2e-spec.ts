import {
  PlaylistControllerFindAllResponse,
  PreacherControllerFindAllResponse,
  SectionControllerFindAllResponse,
  SermonControllerFindAllResponse,
} from '../src/generated';

const DEFAULT_BASE_URL = 'http://localhost:3000';
const FETCH_TIMEOUT_MS = 10_000;
const JEST_TIMEOUT_MS = 30_000;

const baseUrl = (process.env.E2E_BASE_URL ?? DEFAULT_BASE_URL).replace(
  /\/+$/,
  '',
);
const isExplicitTarget = process.env.E2E_BASE_URL !== undefined;

let unreachableReason: string | null = null;

jest.setTimeout(JEST_TIMEOUT_MS);

function fetchFromTarget(path: string): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

async function fetchJsonOk(path: string): Promise<unknown> {
  const response = await fetchFromTarget(path);
  expect(response.status).toBe(200);
  return response.json();
}

// A local run without a server must not fail: only an explicit E2E_BASE_URL
// turns an unreachable target into a real failure.
function contractTest(name: string, check: () => Promise<void>): void {
  it(name, async () => {
    if (unreachableReason !== null) return;
    await check();
  });
}

describe('Contract smoke (e2e)', () => {
  beforeAll(async () => {
    if (isExplicitTarget) return;

    try {
      const response = await fetchFromTarget('/health');
      if (response.ok) return;
      unreachableReason = `GET /health returned HTTP ${response.status}`;
    } catch (error) {
      unreachableReason =
        error instanceof Error ? error.message : String(error);
    }

    console.warn(
      `[e2e] ${baseUrl} is unreachable (${unreachableReason}) — skipping contract smoke`,
    );
  }, FETCH_TIMEOUT_MS);

  contractTest('GET /health → 200', async () => {
    const response = await fetchFromTarget('/health');
    expect(response.status).toBe(200);
  });

  contractTest(
    'GET /preachers matches PreacherControllerFindAllResponse',
    async () => {
      PreacherControllerFindAllResponse.parse(await fetchJsonOk('/preachers'));
    },
  );

  contractTest(
    'GET /section matches SectionControllerFindAllResponse',
    async () => {
      SectionControllerFindAllResponse.parse(await fetchJsonOk('/section'));
    },
  );

  contractTest(
    'GET /sermons matches SermonControllerFindAllResponse',
    async () => {
      SermonControllerFindAllResponse.parse(
        await fetchJsonOk('/sermons?limit=5'),
      );
    },
  );

  contractTest(
    'GET /playlists matches PlaylistControllerFindAllResponse',
    async () => {
      PlaylistControllerFindAllResponse.parse(
        await fetchJsonOk('/playlists?limit=5'),
      );
    },
  );
});
