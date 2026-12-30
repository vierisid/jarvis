import type { BriefRoomModule } from "../../contracts";

// Settings > AI model. The host supplies the body; it shows the provider and model choices the old dashboard already saved.
export const registration = { id: "ai", title: "AI model", legacyRoom: "settings" } satisfies BriefRoomModule;
