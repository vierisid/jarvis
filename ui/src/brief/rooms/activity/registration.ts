import type { BriefRoomModule } from "../../contracts";

// Settings > Activity: what Pillow did and what failed. The host supplies the body, which reads the same feed the old Logs screen did.
export const registration = { id: "activity", title: "Activity", legacyRoom: "logs" } satisfies BriefRoomModule;
