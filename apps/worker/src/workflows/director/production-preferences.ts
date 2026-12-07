import {
  creativeBriefSchema,
  EPISODE_FORMAT_CATALOG,
  outputFormatSchema,
  storyConceptArtifactSchema,
  type ArtifactPatch,
  type CreativeBrief,
  type CreativeDecisionUpdate,
  type OutputFormat,
  type StoryConceptArtifact,
} from "@story-engine/contracts";
import type {
  CreationDecisionEntity,
  CreationMessageEntity,
} from "@story-engine/domain";

/**
 * Documented non-creator system fallbacks used ONLY when a downstream generation workflow
 * strictly requires a concrete episode output format, runtime, or provisional pacing count
 * after the creator chose to leave those production dimensions undecided.
 *
 * These values MUST NOT be recorded as creator-established decisions or written back into
 * `briefSummary` or `StoryConceptArtifact`.
 */
export const PROVISIONAL_SYSTEM_EPISODE_FORMAT: OutputFormat = "novel_prose";
export const PROVISIONAL_SYSTEM_EPISODE_DURATION_MINUTES = 7;
export const PROVISIONAL_SYSTEM_ARC_EPISODE_COUNT = 5;

const NEGATION_PREFIX_PATTERN =
  /\b(no|not|never|avoid|without|reject|rejected|rejecting|skip|don'?t(?:\s+want|\s+use|\s+make\s+it|\s+assume|\s+lock)?|do not(?:\s+want|\s+use|\s+make\s+it|\s+assume|\s+lock)?|rather than|instead of)\b/;

const PRODUCTION_DECISION_TOPICS = new Set([
  "target_format",
  "requested_format",
  "episode_format",
  "format",
  "target_duration",
  "requested_duration",
  "episode_duration",
  "target_episode_count",
  "episode_count",
  "age_rating",
  "target_audience",
]);

const FORMAT_MATCHERS: ReadonlyArray<{ format: OutputFormat; regex: RegExp }> = [
  {
    format: "interactive_fiction",
    regex: /\b(interactive[\s_-]?fiction|choose[\s_-]?your[\s_-]?own|branching[\s_-]?story)\b/gi,
  },
  {
    format: "stage_play",
    regex: /\b(stage[\s_-]?play|theatre[\s_-]?play|theater[\s_-]?play)\b/gi,
  },
  {
    format: "audiobook_narration",
    regex: /\b(audiobook[\s_-]?narration|audiobook)\b/gi,
  },
  {
    format: "novel_prose",
    regex:
      /\b(novel[\s_-]?prose|novel[\s_-]?style|novel[\s_-]?format|as a novel|into a novel|written as a novel|(?:write|develop|create|craft|serialize|plan|tell|structure)\s+(?:it\s+|this\s+)?(?:as\s+)?(?:a|an|this)\s+(?:[a-z-]+\s+){0,4}?novel\b(?!\s+(?:idea|concept|approach|way|method|take|twist|tech|technology|premise)))\b/gi,
  },
  {
    format: "short_story",
    regex: /\b(short[\s_-]?story)\b/gi,
  },
  {
    format: "audio_drama",
    regex: /\b(audio[\s_-]?drama|podcast\s+drama|audio\s+series|fiction\s+podcast|radio\s+drama)\b/gi,
  },
  {
    format: "narration_script",
    regex: /\b(narration[\s_-]?script)\b/gi,
  },
  {
    format: "screenplay",
    regex: /\b(screenplay|(?:film|tv|television|pilot)\s+script)\b/gi,
  },
  {
    format: "prose",
    regex: /\bprose\b/gi,
  },
];

function isNegatedAt(text: string, index: number): boolean {
  const prefix = text.slice(Math.max(0, index - 36), index).toLowerCase();
  return NEGATION_PREFIX_PATTERN.test(prefix);
}

/**
 * Extracts a creator-requested episode format from natural language while ignoring negated
 * mentions (e.g., "not an audio drama", "reject audio_drama").
 */
export function detectRequestedFormatFromText(text: string): OutputFormat | null {
  for (const matcher of FORMAT_MATCHERS) {
    matcher.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = matcher.regex.exec(text)) !== null) {
      if (!isNegatedAt(text, match.index)) {
        return matcher.format;
      }
    }
  }
  return null;
}

const FORMAT_DEFAULT_ACCEPTANCE_REGEX =
  /^(?:default|use\s+(?:the\s+)?default|keep\s+(?:the\s+)?default|yes|yeah|yep|yup|sure|ok|okay|sounds\s+good|go\s+ahead|proceed|continue|novel(?:\s*\(?default\)?)?|novel[-_\s]+style(?:\s+prose)?(?:\s*\(?default\)?)?|novel[-_\s]+prose)[.!?]*$/i;

const FORMAT_CANCEL_REGEX =
  /^(?:cancel|never\s*mind|nevermind|hold\s+on|not\s+yet|wait|stop)[.!?]*$/i;

/**
 * Resolves a creator's reply when explicitly answering a format selection prompt
 * (either choosing a format name/number or accepting the Novel-style prose default).
 */
export function resolveFormatSelectionReply(text: string): OutputFormat | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const detected = detectRequestedFormatFromText(trimmed);
  if (detected) return detected;

  if (FORMAT_DEFAULT_ACCEPTANCE_REGEX.test(trimmed)) {
    return PROVISIONAL_SYSTEM_EPISODE_FORMAT;
  }

  const numberMatch = /^(?:option\s+|#)?([1-7])(?:[.)\s]|$)/i.exec(trimmed);
  if (numberMatch) {
    const idx = Number.parseInt(numberMatch[1] ?? "", 10) - 1;
    const item = EPISODE_FORMAT_CATALOG[idx];
    if (item) return item.id;
  }

  return null;
}

export function isPendingFormatCancelText(text: string): boolean {
  return FORMAT_CANCEL_REGEX.test(text.trim());
}

/**
 * Extracts formats explicitly rejected by the creator (e.g., "no audio drama",
 * "reject audio_drama", "don't make it a screenplay").
 */
export function detectRejectedFormatsFromText(text: string): OutputFormat[] {
  const rejected = new Set<OutputFormat>();
  for (const matcher of FORMAT_MATCHERS) {
    matcher.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = matcher.regex.exec(text)) !== null) {
      if (isNegatedAt(text, match.index)) {
        rejected.add(matcher.format);
      }
    }
  }
  return Array.from(rejected);
}

export function detectExplicitDurationMinutes(text: string): number | null {
  const patterns = [
    /\b(\d{1,3})\s*(?:-|\s)?(?:min|mins|minute|minutes)\b(?:\s+(?:per\s+)?(?:episode|episodes|installment|installments|chapter|chapters|long|runtime))?/gi,
    /\b(?:episodes?|runtime|installments?)\s+(?:of|around|about|~)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b/gi,
  ];
  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (isNegatedAt(text, match.index)) continue;
      const num = Number.parseInt(match[1] ?? "", 10);
      if (Number.isInteger(num) && num >= 1 && num <= 60) {
        return num;
      }
    }
  }
  return null;
}

export function detectExplicitEpisodeCount(text: string): number | null {
  const patterns = [
    /\b(\d{1,2})\s*(?:-|\s)?(?:episode|episodes|part|parts|chapter|chapters|installment|installments)\b/gi,
    /\b(?:season\s+of|series\s+of|arc\s+of|total\s+of)\s+(\d{1,2})\b/gi,
  ];
  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (isNegatedAt(text, match.index)) continue;
      const num = Number.parseInt(match[1] ?? "", 10);
      if (Number.isInteger(num) && num >= 2 && num <= 24) {
        return num;
      }
    }
  }
  return null;
}

const CANONICAL_RATINGS: ReadonlyArray<{ regex: RegExp; canonical: string }> = [
  { regex: /\bPG-13\b/gi, canonical: "PG-13" },
  { regex: /\bTV-14\b/gi, canonical: "TV-14" },
  { regex: /\bTV-MA\b/gi, canonical: "TV-MA" },
  { regex: /\bTV-PG\b/gi, canonical: "TV-PG" },
  { regex: /\bTV-Y7\b/gi, canonical: "TV-Y7" },
  { regex: /\bTV-G\b/gi, canonical: "TV-G" },
  { regex: /\bTV-Y\b/gi, canonical: "TV-Y" },
  { regex: /\bNC-17\b/gi, canonical: "NC-17" },
  {
    regex: /\b(?:rated|age[\s_-]?rating(?:\s+is|\s+of)?|rating(?:\s+of)?)\s*:?\s*(G|PG|R|18\+|16\+|13\+|Mature|All Ages)\b/gi,
    canonical: "$1",
  },
];

export function detectExplicitAgeRating(text: string): string | null {
  for (const entry of CANONICAL_RATINGS) {
    entry.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = entry.regex.exec(text)) !== null) {
      if (isNegatedAt(text, match.index)) continue;
      if (entry.canonical === "$1") {
        const raw = (match[1] ?? "").trim();
        if (!raw) continue;
        if (/^mature$/i.test(raw)) return "Mature";
        if (/^all ages$/i.test(raw)) return "All Ages";
        return raw.toUpperCase();
      }
      return entry.canonical;
    }
  }
  return null;
}

export function detectExplicitTargetAudience(text: string): string | null {
  const regex =
    /\b(?:target\s+audience(?:\s+is|\s+of)?\s*:?\s*|aimed\s+at\s+|written\s+for\s+|intended\s+for\s+|audience(?:\s+is|\s+of)?\s*:?\s*)(young adults?|ya(?:\s+readers)?|teens?|teenagers|middle grade|children|kids|adults?|mature audiences?|general audiences?|family)\b/gi;
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (isNegatedAt(text, match.index)) continue;
    const raw = (match[1] ?? "").toLowerCase().trim();
    if (raw.startsWith("young adult") || raw.startsWith("ya")) return "Young Adult";
    if (raw.startsWith("teen")) return "Teens";
    if (raw === "middle grade") return "Middle Grade";
    if (raw === "children" || raw === "kids") return "Kids";
    if (raw.startsWith("mature")) return "Mature Adult";
    if (raw.startsWith("adult")) return "Adult";
    if (raw.startsWith("general") || raw === "family") return "General";
  }
  return null;
}

export function isApprovalOfProposedFormat(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /\b(accept|approve|use|go with|lock in|confirm|adopt)\b.{0,32}\b(proposed|recommended|suggested)\s+(?:format|medium)\b/.test(
    lower,
  );
}

export interface ExplicitProductionPreferences {
  targetFormat: OutputFormat | null;
  requestedDurationMinutes: number | null;
  targetEpisodeCount: number | null;
  ageRating: string | null;
  targetAudience: string | null;
  rejectedFormats: OutputFormat[];
  formatMentionedInCurrentTurn: OutputFormat | null;
  durationMentionedInCurrentTurn: number | null;
  episodeCountMentionedInCurrentTurn: number | null;
  ageRatingMentionedInCurrentTurn: string | null;
  audienceMentionedInCurrentTurn: string | null;
}

function isUserAuthoritativeStatus(status: string): boolean {
  return status === "user_approved" || status === "user_established";
}

function formatSlugMatchesDecisionValue(format: OutputFormat, decisionValue: string): boolean {
  const norm = decisionValue.toLowerCase().trim();
  const spaced = format.replace(/_/g, " ");
  return norm === format || norm === spaced || norm.includes(format) || norm.includes(spaced);
}

/**
 * Computes the creator-verified production configuration from:
 * 1) Active user-established / user-approved decisions & user-pinned `acceptedDecisions`
 * 2) User chat messages in chronological order (including rejections & proposal approvals)
 *
 * AI-generated defaults never enter this state as user decisions.
 */
export function resolveExplicitProductionPreferences(params: {
  userText: string;
  recentMessages?: CreationMessageEntity[];
  decisions?: CreationDecisionEntity[];
  brief?: CreativeBrief | Record<string, unknown>;
}): ExplicitProductionPreferences {
  const { userText, recentMessages = [], decisions = [], brief } = params;
  const parsedBrief = creativeBriefSchema.safeParse(brief ?? {});
  const rejectedFormats = new Set<OutputFormat>();

  let targetFormat: OutputFormat | null = null;
  let requestedDurationMinutes: number | null = null;
  let targetEpisodeCount: number | null = null;
  let ageRating: string | null = null;
  let targetAudience: string | null = null;

  // 1) Collect existing user-pinned brief entries (`source === "user"` ONLY)
  if (parsedBrief.success) {
    for (const acc of parsedBrief.data.acceptedDecisions) {
      if (acc.source !== "user") continue;
      if (acc.field === "requestedFormat" || acc.field === "targetFormat") {
        const parsedFmt = outputFormatSchema.safeParse(acc.value);
        if (parsedFmt.success) targetFormat = parsedFmt.data;
      } else if (
        acc.field === "requestedDurationMinutes" ||
        acc.field === "targetDurationMinutes"
      ) {
        const num = Number.parseInt(acc.value, 10);
        if (Number.isInteger(num) && num >= 1 && num <= 60) requestedDurationMinutes = num;
      } else if (acc.field === "targetEpisodeCount") {
        const num = Number.parseInt(acc.value, 10);
        if (Number.isInteger(num) && num >= 2 && num <= 24) targetEpisodeCount = num;
      } else if (acc.field === "ageRating" && acc.value.trim()) {
        ageRating = acc.value.trim();
      } else if (acc.field === "targetAudience" && acc.value.trim()) {
        targetAudience = acc.value.trim();
      }
    }
  }

  // 2) Collect active `creationDecisions` (both user_established/user_approved and user_rejected)
  const activeDecisions = decisions.filter((d) => d.status !== "superseded");
  for (const d of activeDecisions) {
    const topic = d.topic.toLowerCase().trim();
    if (d.status === "user_rejected") {
      if (topic === "target_format" || topic.startsWith("avoid_")) {
        for (const fmt of outputFormatSchema.options) {
          if (formatSlugMatchesDecisionValue(fmt, d.value) || formatSlugMatchesDecisionValue(fmt, topic)) {
            rejectedFormats.add(fmt);
          }
        }
      }
      continue;
    }

    if (!isUserAuthoritativeStatus(d.status)) continue;

    if (topic === "target_format" || topic === "requested_format" || topic === "episode_format") {
      const parsedFmt = outputFormatSchema.safeParse(d.value.trim().toLowerCase().replace(/\s+/g, "_"));
      if (parsedFmt.success) {
        targetFormat = parsedFmt.data;
      } else {
        const detected = detectRequestedFormatFromText(d.value);
        if (detected) targetFormat = detected;
      }
    } else if (topic === "target_duration" || topic === "requested_duration") {
      const num = Number.parseInt(d.value, 10);
      if (Number.isInteger(num) && num >= 1 && num <= 60) requestedDurationMinutes = num;
    } else if (topic === "target_episode_count" || topic === "episode_count") {
      const num = Number.parseInt(d.value, 10);
      if (Number.isInteger(num) && num >= 2 && num <= 24) targetEpisodeCount = num;
    } else if (topic === "age_rating" && d.value.trim()) {
      ageRating = d.value.trim();
    } else if (topic === "target_audience" && d.value.trim()) {
      targetAudience = d.value.trim();
    }
  }

  // 3) Replay historical user messages + current user turn in chronological order
  const priorUserTexts = recentMessages
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .filter((c) => c.trim().length > 0 && c.trim() !== userText.trim());
  const allUserTexts = [...priorUserTexts, userText];

  let formatMentionedInCurrentTurn: OutputFormat | null = null;
  let durationMentionedInCurrentTurn: number | null = null;
  let episodeCountMentionedInCurrentTurn: number | null = null;
  let ageRatingMentionedInCurrentTurn: string | null = null;
  let audienceMentionedInCurrentTurn: string | null = null;

  const latestAiProposedFormat = activeDecisions.find(
    (d) =>
      d.status === "ai_proposed" &&
      (d.topic.toLowerCase() === "target_format" ||
        d.topic.toLowerCase() === "suggested_target_format"),
  );

  for (let i = 0; i < allUserTexts.length; i += 1) {
    const msg = allUserTexts[i] ?? "";
    const isCurrent = i === allUserTexts.length - 1;

    for (const rejFmt of detectRejectedFormatsFromText(msg)) {
      rejectedFormats.add(rejFmt);
      if (targetFormat === rejFmt) {
        targetFormat = null;
      }
    }

    let msgFormat = detectRequestedFormatFromText(msg);
    if (!msgFormat && latestAiProposedFormat && isApprovalOfProposedFormat(msg)) {
      msgFormat =
        outputFormatSchema.safeParse(
          latestAiProposedFormat.value.trim().toLowerCase().replace(/\s+/g, "_"),
        ).data ?? detectRequestedFormatFromText(latestAiProposedFormat.value);
    }
    if (msgFormat) {
      rejectedFormats.delete(msgFormat);
      targetFormat = msgFormat;
      if (isCurrent) formatMentionedInCurrentTurn = msgFormat;
    }

    const msgDuration = detectExplicitDurationMinutes(msg);
    if (msgDuration !== null) {
      requestedDurationMinutes = msgDuration;
      if (isCurrent) durationMentionedInCurrentTurn = msgDuration;
    }

    const msgCount = detectExplicitEpisodeCount(msg);
    if (msgCount !== null) {
      targetEpisodeCount = msgCount;
      if (isCurrent) episodeCountMentionedInCurrentTurn = msgCount;
    }

    const msgRating = detectExplicitAgeRating(msg);
    if (msgRating !== null) {
      ageRating = msgRating;
      if (isCurrent) ageRatingMentionedInCurrentTurn = msgRating;
    }

    const msgAudience = detectExplicitTargetAudience(msg);
    if (msgAudience !== null) {
      targetAudience = msgAudience;
      if (isCurrent) audienceMentionedInCurrentTurn = msgAudience;
    }
  }

  return {
    targetFormat,
    requestedDurationMinutes,
    targetEpisodeCount,
    ageRating,
    targetAudience,
    rejectedFormats: Array.from(rejectedFormats),
    formatMentionedInCurrentTurn,
    durationMentionedInCurrentTurn,
    episodeCountMentionedInCurrentTurn,
    ageRatingMentionedInCurrentTurn,
    audienceMentionedInCurrentTurn,
  };
}

/**
 * Strips any unrequested AI production defaults from a generated or revised `StoryConceptArtifact`
 * and guarantees any creator-established production choices remain intact.
 */
export function enforceProductionNeutralityOnConcept(
  concept: StoryConceptArtifact,
  explicit: ExplicitProductionPreferences,
): StoryConceptArtifact {
  return {
    ...concept,
    targetFormat: explicit.targetFormat,
    targetDurationMinutes: explicit.requestedDurationMinutes,
    targetEpisodeCount: explicit.targetEpisodeCount,
    targetAudience: explicit.targetAudience,
    contentBoundaries: {
      ...concept.contentBoundaries,
      ageRating: explicit.ageRating,
    },
  };
}

export function buildUserProductionDecisionUpdates(params: {
  explicit: ExplicitProductionPreferences;
  artifactType?: "story_concept";
  artifactRevision?: number;
  rationale?: string;
}): CreativeDecisionUpdate[] {
  const { explicit, artifactType, artifactRevision, rationale } = params;
  const updates: CreativeDecisionUpdate[] = [];
  const meta = {
    ...(artifactType ? { artifactType } : {}),
    ...(artifactRevision !== undefined ? { artifactRevision } : {}),
    rationale: rationale ?? "Explicitly specified by creator",
  };

  if (explicit.targetFormat) {
    updates.push({
      topic: "target_format",
      value: explicit.targetFormat,
      status: "user_established",
      origin: "user",
      relatedSections: ["targetFormat"],
      ...meta,
    });
  }
  if (explicit.requestedDurationMinutes !== null) {
    updates.push({
      topic: "target_duration",
      value: String(explicit.requestedDurationMinutes),
      status: "user_established",
      origin: "user",
      relatedSections: ["targetDurationMinutes"],
      ...meta,
    });
  }
  if (explicit.targetEpisodeCount !== null) {
    updates.push({
      topic: "target_episode_count",
      value: String(explicit.targetEpisodeCount),
      status: "user_established",
      origin: "user",
      relatedSections: ["targetEpisodeCount"],
      ...meta,
    });
  }
  if (explicit.ageRating) {
    updates.push({
      topic: "age_rating",
      value: explicit.ageRating,
      status: "user_established",
      origin: "user",
      relatedSections: ["contentBoundaries"],
      ...meta,
    });
  }
  if (explicit.targetAudience) {
    updates.push({
      topic: "target_audience",
      value: explicit.targetAudience,
      status: "user_established",
      origin: "user",
      relatedSections: ["targetAudience", "contentBoundaries"],
      ...meta,
    });
  }

  for (const rejFmt of explicit.rejectedFormats) {
    updates.push({
      topic: "target_format",
      value: rejFmt,
      status: "user_rejected",
      origin: "user",
      relatedSections: ["targetFormat", "contentBoundaries"],
      ...(artifactType ? { artifactType } : {}),
      ...(artifactRevision !== undefined ? { artifactRevision } : {}),
      rationale: "Creator explicitly rejected this production format",
    });
    updates.push({
      topic: `avoid_${rejFmt}`,
      value: rejFmt.replace(/_/g, " "),
      status: "user_rejected",
      origin: "user",
      relatedSections: ["targetFormat", "contentBoundaries"],
      ...(artifactType ? { artifactType } : {}),
      ...(artifactRevision !== undefined ? { artifactRevision } : {}),
      rationale: "Creator explicitly rejected this production format",
    });
  }

  return updates;
}

/**
 * Filters out hallucinated production-level `decisionUpdates` from LLM outputs so undecided
 * production dimensions are never masqueraded as user decisions, and rejected formats are
 * never re-proposed.
 */
export function filterModelDecisionUpdatesForNeutrality(params: {
  updates: CreativeDecisionUpdate[];
  explicit: ExplicitProductionPreferences;
  userAlreadyEstablishedTopics?: ReadonlySet<string>;
}): CreativeDecisionUpdate[] {
  const { updates, explicit, userAlreadyEstablishedTopics } = params;
  return updates.filter((u) => {
    const topicLower = u.topic.toLowerCase().trim();
    if (userAlreadyEstablishedTopics?.has(topicLower) && u.origin !== "user") {
      return false;
    }

    if (PRODUCTION_DECISION_TOPICS.has(topicLower)) {
      if (topicLower.includes("format")) {
        for (const rej of explicit.rejectedFormats) {
          if (formatSlugMatchesDecisionValue(rej, u.value)) return false;
        }
        // Only allow user-origin format decisions if creator explicitly specified one
        if (u.origin === "user" && !explicit.targetFormat) return false;
      }
      if (topicLower.includes("duration") && u.origin === "user" && explicit.requestedDurationMinutes === null) {
        return false;
      }
      if (topicLower.includes("episode_count") && u.origin === "user" && explicit.targetEpisodeCount === null) {
        return false;
      }
      if (topicLower === "age_rating" && u.origin === "user" && !explicit.ageRating) {
        return false;
      }
      if (topicLower === "target_audience" && u.origin === "user" && !explicit.targetAudience) {
        return false;
      }
      if (u.status === "user_established" || u.status === "user_approved") {
        // Never allow LLM output to stamp user_approved/user_established on unverified production fields
        return false;
      }
    }

    return true;
  });
}

export function isProductionDecisionTopic(topic: string): boolean {
  return PRODUCTION_DECISION_TOPICS.has(topic.toLowerCase().trim());
}

/**
 * Reconciles AI-generated field patches on a `story_concept` revision so:
 * 1) Unrequested AI production defaults (e.g. `audio_drama`, `7`, `5`, `PG-13`, `Adult`)
 *    cannot be sneaked onto an undecided concept.
 * 2) Previously creator-approved production values cannot be dropped or altered during
 *    unrelated creative revisions.
 * 3) Explicit production selections or format rejections in the current turn are faithfully
 *    applied to the artifact even if the patch planner omitted them.
 */
export function reconcileConceptPatchesForNeutrality(params: {
  baseRevision: number;
  currentContent: Record<string, unknown>;
  patches: ArtifactPatch[];
  explicit: ExplicitProductionPreferences;
  rejectedFormatsInTurn: OutputFormat[];
}): ArtifactPatch[] {
  const { baseRevision, currentContent, patches, explicit, rejectedFormatsInTurn } = params;
  const parsedCurrent = storyConceptArtifactSchema.safeParse(currentContent);
  const curr = parsedCurrent.success ? parsedCurrent.data : null;

  const filtered: ArtifactPatch[] = [];
  for (const patch of patches) {
    const topField = patch.path.split(/[./]/).filter(Boolean)[0] ?? "";

    if (topField === "targetFormat") {
      if (explicit.targetFormat === null) {
        continue;
      }
      if (patch.value !== explicit.targetFormat) {
        filtered.push({
          ...patch,
          value: explicit.targetFormat,
        });
        continue;
      }
      filtered.push(patch);
      continue;
    }

    if (topField === "targetDurationMinutes") {
      if (explicit.requestedDurationMinutes === null) {
        continue;
      }
      if (patch.value !== explicit.requestedDurationMinutes) {
        filtered.push({
          ...patch,
          value: explicit.requestedDurationMinutes,
        });
        continue;
      }
      filtered.push(patch);
      continue;
    }

    if (topField === "targetEpisodeCount") {
      if (explicit.targetEpisodeCount === null) {
        continue;
      }
      if (patch.value !== explicit.targetEpisodeCount) {
        filtered.push({
          ...patch,
          value: explicit.targetEpisodeCount,
        });
        continue;
      }
      filtered.push(patch);
      continue;
    }

    if (topField === "targetAudience") {
      if (explicit.targetAudience === null) {
        continue;
      }
      if (patch.value !== explicit.targetAudience) {
        filtered.push({
          ...patch,
          value: explicit.targetAudience,
        });
        continue;
      }
      filtered.push(patch);
      continue;
    }

    if (patch.path === "contentBoundaries.ageRating" || patch.path === "/contentBoundaries/ageRating") {
      if (explicit.ageRating === null && curr?.contentBoundaries.ageRating === null) {
        continue;
      }
      if (patch.value !== explicit.ageRating) {
        filtered.push({
          ...patch,
          value: explicit.ageRating,
        });
        continue;
      }
      filtered.push(patch);
      continue;
    }

    if (topField === "contentBoundaries" && typeof patch.value === "object" && patch.value !== null && !Array.isArray(patch.value)) {
      const obj = patch.value as Record<string, unknown>;
      filtered.push({
        ...patch,
        value: {
          ...obj,
          ageRating: explicit.ageRating,
        },
      });
      continue;
    }

    filtered.push(patch);
  }

  const hasFieldPatch = (field: string) =>
    filtered.some((p) => (p.path.split(/[./]/).filter(Boolean)[0] ?? "") === field);

  const shouldClearRejectedFormat =
    rejectedFormatsInTurn.length > 0 &&
    curr?.targetFormat !== null &&
    curr?.targetFormat !== undefined &&
    rejectedFormatsInTurn.includes(curr.targetFormat);

  if (
    !hasFieldPatch("targetFormat") &&
    ((explicit.formatMentionedInCurrentTurn !== null &&
      curr?.targetFormat !== explicit.formatMentionedInCurrentTurn) ||
      shouldClearRejectedFormat)
  ) {
    filtered.push({
      targetArtifactType: "story_concept",
      baseRevision,
      operation: "replace_field",
      path: "targetFormat",
      value: explicit.targetFormat,
      reason: shouldClearRejectedFormat
        ? "Cleared rejected production format per creator instruction"
        : "Recorded creator-selected production format",
      affectedFields: ["targetFormat"],
    });
  }

  if (
    !hasFieldPatch("targetDurationMinutes") &&
    explicit.durationMentionedInCurrentTurn !== null &&
    curr?.targetDurationMinutes !== explicit.durationMentionedInCurrentTurn
  ) {
    filtered.push({
      targetArtifactType: "story_concept",
      baseRevision,
      operation: "replace_field",
      path: "targetDurationMinutes",
      value: explicit.durationMentionedInCurrentTurn,
      reason: "Recorded creator-selected episode duration",
      affectedFields: ["targetDurationMinutes"],
    });
  }

  if (
    !hasFieldPatch("targetEpisodeCount") &&
    explicit.episodeCountMentionedInCurrentTurn !== null &&
    curr?.targetEpisodeCount !== explicit.episodeCountMentionedInCurrentTurn
  ) {
    filtered.push({
      targetArtifactType: "story_concept",
      baseRevision,
      operation: "replace_field",
      path: "targetEpisodeCount",
      value: explicit.episodeCountMentionedInCurrentTurn,
      reason: "Recorded creator-selected episode count",
      affectedFields: ["targetEpisodeCount"],
    });
  }

  if (
    !hasFieldPatch("ageRating") &&
    !hasFieldPatch("contentBoundaries") &&
    explicit.ageRatingMentionedInCurrentTurn !== null &&
    curr?.contentBoundaries.ageRating !== explicit.ageRatingMentionedInCurrentTurn
  ) {
    filtered.push({
      targetArtifactType: "story_concept",
      baseRevision,
      operation: "replace_field",
      path: "contentBoundaries",
      value: {
        exclusions: curr?.contentBoundaries.exclusions ?? [],
        ...(curr?.contentBoundaries.notes ? { notes: curr.contentBoundaries.notes } : {}),
        ageRating: explicit.ageRatingMentionedInCurrentTurn,
      },
      reason: "Recorded creator-selected age rating",
      affectedFields: ["contentBoundaries"],
    });
  }

  if (
    !hasFieldPatch("targetAudience") &&
    explicit.audienceMentionedInCurrentTurn !== null &&
    curr?.targetAudience !== explicit.audienceMentionedInCurrentTurn
  ) {
    filtered.push({
      targetArtifactType: "story_concept",
      baseRevision,
      operation: "replace_field",
      path: "targetAudience",
      value: explicit.audienceMentionedInCurrentTurn,
      reason: "Recorded creator-selected target audience",
      affectedFields: ["targetAudience"],
    });
  }

  return filtered;
}
