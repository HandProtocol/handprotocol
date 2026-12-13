"use server";

/*
  UX Inspector server actions.

  Pins are user-generated metadata about the public site; there is no
  markdown counterpart. Every write goes through the SSR client first so
  RLS applies, but we keep an admin-client path for the rare case where a
  pin is dropped by an operator who is signed into the public site but
  not the command center (the inspector route itself is gated, so this
  is mostly defensive).

  createPin also kicks off a Telegram notification — best effort, never
  blocks the write.
*/

import { revalidatePath } from "next/cache";
import { createClient as createServerClient } from "@/lib/supabase/server";
import {
  can,
  getCurrentUser,
  requireCapability,
  type CapabilityProof,
} from "@/lib/supabase/profile";
import {
  serviceWriteClient,
  serviceWriteConfigured as configured,
} from "@/lib/supabase/service-write";
import { notifyTelegram } from "./notify";
import {
  PIN_PRIORITIES,
  PIN_STATUSES,
  type FeedbackPin,
  type PinPriority,
  type PinStatus,
  type PinBoundingBox,
  type PinElementContext,
} from "./types";

// Pins write through the session client so RLS applies too. The service
// role is only a fallback, and it needs the proof like every other write.
async function writeClient(proof: CapabilityProof) {
  if (!configured()) {
    throw new Error("Supabase env vars are not set");
  }
  try {
    return await createServerClient();
  } catch {
    return serviceWriteClient(proof);
  }
}

// Triagers may edit or delete any pin; everyone else only their own.
function mayEditAny(proof: CapabilityProof): boolean {
  return can(proof, "feedback.triage");
}

export type CreatePinInput = {
  page_url: string;
  page_title?: string | null;
  selector_primary: string;
  selector_fallback?: string[];
  element_tag?: string | null;
  element_classes?: string[];
  element_text?: string | null;
  bounding_box?: PinBoundingBox | null;
  comment: string;
  priority: PinPriority;
  element_context?: PinElementContext | null;
  viewport_width?: number | null;
  screenshot_url?: string | null;
};

export async function createPin(input: CreatePinInput): Promise<FeedbackPin> {
  const proof = await requireCapability("comment");
  if (!input.comment?.trim()) throw new Error("Comment is required");
  if (!input.selector_primary?.trim())
    throw new Error("selector_primary is required");
  if (!input.page_url?.trim()) throw new Error("page_url is required");
  if (!(PIN_PRIORITIES as readonly string[]).includes(input.priority)) {
    throw new Error(`Invalid priority: ${input.priority}`);
  }

  const user = await getCurrentUser();

  const row = {
    page_url: input.page_url,
    page_title: input.page_title ?? null,
    selector_primary: input.selector_primary,
    selector_fallback: input.selector_fallback ?? [],
    element_tag: input.element_tag ?? null,
    element_classes: input.element_classes ?? [],
    element_text: input.element_text ?? null,
    bounding_box: input.bounding_box ?? null,
    comment: input.comment.trim(),
    priority: input.priority,
    status: "open" as PinStatus,
    author_id: proof.id,
    author_email: user?.email ?? null,
    author_name: proof.display_name ?? user?.email ?? null,
    element_context: input.element_context ?? null,
    viewport_width: input.viewport_width ?? null,
    screenshot_url: input.screenshot_url ?? null,
  };

  const client = await writeClient(proof);
  const { data, error } = await client
    .from("feedback_pins")
    .insert(row)
    .select()
    .single();

  if (error || !data) {
    throw new Error(`Could not save the pin: ${error?.message ?? "no data"}`);
  }

  const pin = data as FeedbackPin;

  // Fire-and-forget Telegram broadcast. notifyTelegram handles its own
  // errors so the user-facing action is never blocked by an outage.
  notifyTelegram(pin).catch(() => {});

  revalidatePath("/pins");
  revalidatePath("/inspector");

  return pin;
}

// The author may move their own pin (RLS feedback_pins_contributor_update_own
// allows it); feedback.triage moves any pin.
export async function updatePinStatus(id: string, status: PinStatus) {
  const proof = await requireCapability("comment");
  if (!(PIN_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`Invalid status: ${status}`);
  }
  const client = await writeClient(proof);
  let query = client.from("feedback_pins").update({ status }).eq("id", id);
  if (!mayEditAny(proof)) query = query.eq("author_id", proof.id);
  const { data, error } = await query.select("id");
  if (error) throw new Error(`Could not update status: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error("You can only move your own pins.");
  }
  revalidatePath("/pins");
  revalidatePath("/inspector");
}

export async function updatePinComment(id: string, comment: string) {
  const proof = await requireCapability("comment");
  const trimmed = comment.trim();
  if (!trimmed) throw new Error("Comment cannot be empty");
  const client = await writeClient(proof);
  let query = client
    .from("feedback_pins")
    .update({ comment: trimmed })
    .eq("id", id);
  if (!mayEditAny(proof)) query = query.eq("author_id", proof.id);
  const { data, error } = await query.select("id");
  if (error) throw new Error(`Could not update comment: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error("You can only edit your own pins.");
  }
  revalidatePath("/pins");
}

export async function updatePinPriority(id: string, priority: PinPriority) {
  const proof = await requireCapability("comment");
  if (!(PIN_PRIORITIES as readonly string[]).includes(priority)) {
    throw new Error(`Invalid priority: ${priority}`);
  }
  const client = await writeClient(proof);
  let query = client.from("feedback_pins").update({ priority }).eq("id", id);
  if (!mayEditAny(proof)) query = query.eq("author_id", proof.id);
  const { data, error } = await query.select("id");
  if (error) throw new Error(`Could not update priority: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error("You can only change your own pins.");
  }
  revalidatePath("/pins");
}

// Triage only: RLS has no delete policy for contributors (migrations 015,
// 022), so an author's own delete could never succeed through the session client.
export async function deletePin(id: string) {
  const proof = await requireCapability("feedback.triage");
  const client = await writeClient(proof);
  const { data, error } = await client
    .from("feedback_pins")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) throw new Error(`Could not delete pin: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error("That pin is already gone.");
  }
  revalidatePath("/pins");
  revalidatePath("/inspector");
}

export async function addPinReply(id: string, text: string) {
  const proof = await requireCapability("comment");
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Reply cannot be empty");

  const user = await getCurrentUser();
  const author = proof.display_name ?? user?.email ?? "anon";

  const client = await writeClient(proof);
  // Read current thread, append, write back. The session client keeps RLS
  // on; the service-role fallback needs the proof above.
  const { data: existing, error: readErr } = await client
    .from("feedback_pins")
    .select("thread")
    .eq("id", id)
    .maybeSingle();
  if (readErr || !existing) {
    throw new Error(`Could not load pin: ${readErr?.message ?? "not found"}`);
  }

  const current = Array.isArray((existing as { thread: unknown }).thread)
    ? ((existing as { thread: unknown }).thread as FeedbackPin["thread"])
    : [];
  const next = [
    ...current,
    { author, text: trimmed, time: new Date().toISOString() },
  ];

  const { error } = await client
    .from("feedback_pins")
    .update({ thread: next })
    .eq("id", id);
  if (error) throw new Error(`Could not save reply: ${error.message}`);

  revalidatePath("/pins");
  revalidatePath("/inspector");
}
