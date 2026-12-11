import z from "@deepseek-ai/schemastery";
import { Context } from "@deepseek-ai/cordis";
/** Input modalities Loomy's official chat gateway currently accepts. */
type LoomyModality = 'text' | 'image' | 'audio' | 'video';
/** One model row as this plugin serves it (already filtered to chat models). */
interface LoomyModel {
  id: string;
  name: string;
  description?: string;
  /** Accepted input modalities; `text` is always present for a chat model. */
  inputTypes: readonly LoomyModality[];
  /** Context window in tokens; always a positive integer so DSH never rejects the route. */
  contextWindow: number;
  /** Output cap, when the directory declares one. */
  maxTokens?: number;
  /** Wire values for the reasoning levels this model actually offers (`off` included). */
  reasoningEfforts?: Partial<Record<LoomyReasoningLevel | 'off', string | null>>;
  /** The level the model runs when the user picks nothing. */
  defaultEffort?: LoomyReasoningLevel;
  /** Billing multiplier shown next to the name, when the directory publishes one. */
  multiplier?: number;
  /** Points per million tokens, when published. */
  pricing?: LoomyTokenPricing;
}
type LoomyReasoningLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
interface LoomyTokenPricing {
  input_points_per_million_tokens: number;
  output_points_per_million_tokens: number;
  cached_input_points_per_million_tokens: number;
}
/**
 * Apply the user's saved model selection.
 *
 * An empty selection means "serve the whole directory", not "serve nothing" —
 * a plugin that has never been configured still has to expose models, and the
 * alternative (empty picker until the user saves) is the failure mode this
 * rule exists to avoid.
 */
declare function selectModels(models: readonly LoomyModel[], enabled: readonly string[]): readonly LoomyModel[];
/** Stable plugin name; also the settings namespace fallback. */
declare const name = "dsh-connect-loomy";
declare const inject: string[];
interface Config {
  /** Master switch: off withdraws the provider from DSH entirely. */
  enabled: boolean;
  /** Serve only these ids; empty serves the whole directory. */
  enabledModelIds: string[];
  /**
   * A model-session token pasted by the user. Necessary only where the system
   * key store cannot be read (Linux, or a moved install); it always wins over
   * the local cache.
   */
  manualSession: string;
  /** Optional `X-Loomy-Device-ID` override. */
  manualDeviceId: string;
  /** Opt-in: lets the model call `loomy_draw_image`, which spends points per picture. */
  drawImageEnabled: boolean;
  /** Image model used when the caller does not name one; empty picks the first. */
  imageModelId: string;
  /**
   * Pin requests to one pooled account (its `userId`). Empty follows whatever
   * Loomy is signed into right now — the behaviour every earlier version had.
   */
  activeAccountId: string;
  /**
   * Opt-in: try the daily check-in once a day. It NEVER solves a captcha: when
   * the risk engine asks for verification the card says so and the user collects
   * in Loomy. Off by default because it spends the user's one claim per day if
   * the account is not the one they meant.
   */
  autoCheckIn: boolean;
}
declare const Config: z<Config>;
/** The namespace the host actually serves: the Loader entry id when there is one. */
declare function settingsNamespaceOf(ctx: unknown): string;
declare function apply(ctx: Context, config: Config): void;
export { Config, apply, inject, name, selectModels, settingsNamespaceOf };