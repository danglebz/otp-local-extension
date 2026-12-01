// In-memory stand-ins for the chrome.* APIs used by src/lib (storage + alarms).
import { beforeEach } from 'vitest';

type Data = Record<string, unknown>;

function storageArea() {
  let data: Data = {};
  return {
    get(key: string): Promise<Data> {
      return Promise.resolve(key in data ? { [key]: structuredClone(data[key]) } : {});
    },
    set(items: Data): Promise<void> {
      data = { ...data, ...structuredClone(items) };
      return Promise.resolve();
    },
    remove(key: string): Promise<void> {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- test double
      delete data[key];
      return Promise.resolve();
    },
    dump: (): Data => data,
    reset: (): void => {
      data = {};
    },
  };
}

export const alarms = new Map<string, chrome.alarms.AlarmCreateInfo>();
export const local = storageArea();
export const session = storageArea();

Object.assign(globalThis, {
  chrome: {
    storage: { local, session },
    alarms: {
      create: (name: string, info: chrome.alarms.AlarmCreateInfo) => {
        alarms.set(name, info);
        return Promise.resolve();
      },
      clear: (name: string) => Promise.resolve(alarms.delete(name)),
    },
  },
});

beforeEach(() => {
  local.reset();
  session.reset();
  alarms.clear();
});
