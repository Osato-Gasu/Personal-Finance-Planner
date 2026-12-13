import type { Session } from "../src/app/web/view";

export const session: Session = {
  synthetic: true,
  read() {
    switch (localStorage.getItem("fixture-session")) {
      case "denied":
        return { state: "denied" };
      case "out":
        return { state: "signedOut" };
      case "unknown":
        return { state: "unknown" };
      case "next":
        return {
          state: "verified",
          confirmed: {
            revision: 2,
            syncedAt: "2026-12-13T02:00:00.000Z",
            balance: 2300,
          },
        };
      default:
        return {
          state: "verified",
          confirmed: {
            revision: 1,
            syncedAt: "2026-12-13T01:00:00.000Z",
            balance: 1200,
          },
        };
    }
  },
  signOut() {
    localStorage.setItem("fixture-session", "out");
  },
};
