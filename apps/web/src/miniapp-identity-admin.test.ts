import { describe, expect, it } from "vitest";

import {
  identityMayArchive,
  invitationHistoryCount,
  invitationStatus,
  visibleInvitations,
  type MiniappIdentity,
  type MiniappInvitation,
} from "./miniapp-identity-admin.js";

const identity = (userId: string | null): MiniappIdentity => ({
  bindingCode: "WX-123456789ABC",
  boundAt: null,
  firstSeenAt: "2026-09-05T00:00:00.000Z",
  id: "00000000-0000-4000-8000-000000000001",
  lastSeenAt: "2026-09-05T00:00:00.000Z",
  roleKeys: [],
  userDisplayName: null,
  userId,
  username: null,
  wechatNickname: null,
});

const invitation = (
  claimedAt: string | null,
  revokedAt: string | null,
): MiniappInvitation => ({
  claimedAt,
  claimedByIdentityId: null,
  createdAt: "2026-09-05T00:00:00.000Z",
  displayName: "前整李师傅",
  id: "00000000-0000-4000-8000-000000000002",
  revokedAt,
  roleKeys: ["front_finishing"],
});

describe("miniapp identity administration", () => {
  it("allows only unassigned identities to be archived", () => {
    expect(identityMayArchive(identity(null))).toBe(true);
    expect(identityMayArchive(identity("00000000-0000-4000-8000-2"))).toBe(
      false,
    );
  });

  it("allows regeneration only while an invitation is active", () => {
    expect(invitationStatus(invitation(null, null))).toEqual({
      active: true,
      label: "待使用",
    });
    expect(
      invitationStatus(invitation("2026-09-05T01:00:00.000Z", null)),
    ).toEqual({ active: false, label: "已领取" });
    expect(
      invitationStatus(invitation(null, "2026-09-05T01:00:00.000Z")),
    ).toEqual({ active: false, label: "已撤销" });
  });

  it("hides historical invitations by default and reveals them on request", () => {
    const active = invitation(null, null);
    const claimed = invitation("2026-09-05T01:00:00.000Z", null);
    const revoked = invitation(null, "2026-09-05T02:00:00.000Z");
    const invitations = [active, claimed, revoked];

    expect(visibleInvitations(invitations, false)).toEqual([active]);
    expect(visibleInvitations(invitations, true)).toEqual(invitations);
    expect(invitationHistoryCount(invitations)).toBe(2);
  });
});
