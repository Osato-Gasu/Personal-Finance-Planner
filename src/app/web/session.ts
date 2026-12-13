import type { Session } from "./view";

// No verified identity provider in this build.
export const session: Session = { read: () => ({ state: "unknown" }) };
