"use client";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * A value that only exists in the browser (today's date in IST, the weekday).
 * Pages are prerendered at build time, so these must not be computed on the server.
 * Returns null during server rendering and hydration, then the browser's value.
 */
export function useClient<T extends string | number | boolean>(get: () => T): T | null {
  return useSyncExternalStore(subscribe, get, () => null);
}
