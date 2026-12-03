import type { Permission } from "./vmrm";
import type { Events } from "./events";

export const SDK_VERSION: 1;
export const PERMISSIONS: Permission[];
export const EVENT_PERMISSIONS: Record<keyof Events, Permission | null>;
export function validateManifest(manifest: unknown): string[];
