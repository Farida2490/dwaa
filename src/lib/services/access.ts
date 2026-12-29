import { db, merchantMembers, requestRecipients, requests, merchants } from "@/db";
import { and, eq } from "drizzle-orm";

export interface RecipientAccessContext {
  recipientId: string;
  requestId: string;
  merchantId: string;
  patientUserId: string;
  recipientState: string;
  requestStatus: string;
  phoneSharedAt: Date | null;
  viewerRole: "patient" | "merchant";
}

export async function verifyRecipientAccess(
  recipientId: string,
  userId: string
): Promise<RecipientAccessContext | null> {
  const [row] = await db
    .select({
      recipientId: requestRecipients.id,
      requestId: requestRecipients.requestId,
      merchantId: requestRecipients.merchantId,
      recipientState: requestRecipients.state,
      phoneSharedAt: requestRecipients.phoneSharedAt,
      patientUserId: requests.userId,
      requestStatus: requests.status,
      merchantStatus: merchants.status,
    })
    .from(requestRecipients)
    .innerJoin(requests, eq(requests.id, requestRecipients.requestId))
    .innerJoin(merchants, eq(merchants.id, requestRecipients.merchantId))
    .where(eq(requestRecipients.id, recipientId))
    .limit(1);

  if (!row) return null;

  if (row.patientUserId === userId) {
    return {
      recipientId: row.recipientId,
      requestId: row.requestId,
      merchantId: row.merchantId,
      patientUserId: row.patientUserId,
      recipientState: row.recipientState,
      requestStatus: row.requestStatus,
      phoneSharedAt: row.phoneSharedAt,
      viewerRole: "patient",
    };
  }

  // Must be an active member of this EXACT merchantId AND merchant must not be suspended
  const [member] = await db
    .select({ merchantId: merchantMembers.merchantId })
    .from(merchantMembers)
    .where(
      and(
        eq(merchantMembers.merchantId, row.merchantId),
        eq(merchantMembers.userId, userId)
      )
    )
    .limit(1);

  if (!member || row.merchantStatus === "suspended") {
    return null;
  }

  return {
    recipientId: row.recipientId,
    requestId: row.requestId,
    merchantId: row.merchantId,
    patientUserId: row.patientUserId,
    recipientState: row.recipientState,
    requestStatus: row.requestStatus,
    phoneSharedAt: row.phoneSharedAt,
    viewerRole: "merchant",
  };
}
