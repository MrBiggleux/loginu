# AI assistance

Optional and **disabled by default**: while the switch in Settings › AI is off, no AI-related
button appears and nothing is sent. The provider layer (transport, GitHub Copilot CLI, keys,
machine policy, model catalog, masking) comes from the Bestiaire kit (`bestiaire-ai`,
`@bestiaire/ai`, submodule `vendor/bestiaire`), shared with Gitsune and Makeneko: a fix goes
into the `bestiaire` repository, then the submodule is bumped. Loginu keeps its own prompts,
commands, settings and analysis history.

## What the assistants do

| Assistant                 | Where                              | Sent                                                                                       |
| ------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------ |
| Explain an event          | Details panel, “Explain” button    | File, format, non-empty columns, full text of the event, the 10 events before it           |
| Natural-language search   | ✨ toolbar button (⌘K / Ctrl+K)    | Description, column names and 12 frequent values of the first 12, period of the view, now  |
| Analyse the selection     | Selection bar “Analyse”, ✨ button | One line per selected event (time, level, source, message), 400 at most, optional question |
| Analyse the view's errors | ✨ button                          | The errors and warnings of the filtered view (400 at most), same shape                     |

- **Masked secrets** (Settings › AI, on by default): `redact` from `@bestiaire/ai` (same
  patterns as the crate's `redact`, common cases tested in the kit) replaces with `••••••`
  passwords and tokens written as `key=value` or in JSON, `Bearer` tokens, JWTs, credentials
  in a URL, recognizable API keys (Anthropic, OpenAI, GitHub, Slack, AWS, Google), PEM
  private keys, and the local part of an email address (the domain stays).
- **Checked filters** (`lib/aiFilters.ts`): the model answers in JSON (columns, operators,
  values, `from` / `to`); unknown columns, operators, regexes and dates are checked. An
  invalid answer is sent back to the model once with its error. Suggested filters show as
  chips and only apply after “Apply”: levels join the toolbar chips (`levels` group), the
  period the `time-window` group.
- **Analysis**: beyond 400 events, the start and end of the selection are sent
  (`[… N events in between not sent]`). Each question adds an exchange to the “AI analyses”
  panel; the model receives the events again, not the previous exchanges.
- **Analysis history**: kept on the machine (the application's local storage, key
  `loginu-analyses`), 30 analyses at most; the lines sent are only kept for the 5 most recent
  (new questions possible), the others are read-only. Nothing is sent back to the model
  without a new request; the panel's trash button deletes an analysis.
- Answers are streamed (`loginu://ai` event) and can be stopped at any time (`ai_cancel`). An
  explanation is kept for the session (going back to the event shows it again).

## Providers

In the order of the settings (kit catalog):

| Provider          | Access                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| Claude            | Anthropic API key (Messages API)                                                                         |
| ChatGPT           | OpenAI API key (Responses API, `store: false`)                                                           |
| Gemini            | Google API key (`streamGenerateContent`)                                                                 |
| GitHub Copilot    | Subscription, through the `copilot` CLI (installed, then signed in by code from Settings, account shown) |
| Local model       | OpenAI-compatible server: LM Studio (1234), Ollama (11434), Jan, llama.cpp                               |
| OpenAI compatible | Chosen “Chat Completions” endpoint (Azure OpenAI, Mistral, OpenRouter…), personal key                    |

Keys are stored in the system keychain (service `loginu`, accounts `ai:anthropic`,
`ai:openai`, `ai:gemini`, `ai:compatible`; `KeyringStore` from `bestiaire-secrets`, the same
names as before: keys already saved are still read), never in a file nor sent back to the
interface. A local model receives less context (24,000 characters instead of 60,000). Model
prices are shown in the interface language (`formatPrice`).

The “OpenAI compatible” provider (taken from Kodama) speaks the same API as the local model
(“Chat Completions”), with the address chosen in Settings › AI (`aiCompatibleUrl`) and the
keychain key as `Authorization: Bearer`; it goes through the Internet client (the machine's
proxy), not through the local model's proxy-less client. “Test” lists its models
(`GET /models`) with the key typed in, otherwise the one in the keychain; a 401 or 403 answer
becomes the “API key rejected” error.

The kit retries on 429 / 503 / 529 before showing “busy” (`Retry-After` honored), reports a
stream cut before the end, recognizes an unknown model or a request that is too long for every
provider, and names the address's host in the errors of a chosen server (`localhost:1234`).
GitHub Copilot CLI runs in an empty folder specific to each request, deleted afterwards (never
a shared temporary folder, where another account on the machine could drop instructions);
Loginu never sees the GitHub token.

## Managed machine and server

The `LOGINU_AI` environment variable overrides the settings:

- `off` (or `0`, `false`, `no`, `disabled`): AI assistance disabled, nothing appears;
- `local`: only the local model is allowed, nothing leaves the machine (an OpenAI-compatible
  endpoint is refused, including listing its models).

The Loginu server (`loginu-server`) does not offer AI assistance: it belongs to the desktop
application, where each user's keys live (`http.ts`: “disabled” policy).

## Code

- `src-tauri/src/ai.rs`: Loginu's prompts (explanation, filters, analysis), written with
  `bestiaire_ai::prompt` (`bounded`, `bounded_lines`, `MASK_RULE`); `assist.rs`: Tauri
  commands, wrappers around the `bestiaire_ai::Ai` service (routing, streaming, cancellation,
  machine policy, keys, GitHub Copilot CLI through `bestiaire_ai::copilot`), error conversion.
- Interface: `lib/assist.ts` (re-exports the `@bestiaire/ai` catalog: providers, models,
  prices, local servers, prompt language), `lib/aiContext.ts` (lines sent),
  `lib/aiFilters.ts`, `lib/aiMarkdown.ts`; `store/assist.ts` (policy, keys, streaming),
  `store/ai.ts` (explanation, search, analysis); components `components/ai/` and
  `components/settings/AiTab.tsx`; demo `lib/backend/demoAi.ts`.
- Errors: kit codes (`ai*`, `copilot*`, `invalidInput`, `processFailed`, `io`, `internal`,
  `invalidUrl`, `blocked`, `timeout`, `network`) taken under the same name in
  `crates/loginu-core/src/error.rs` and translated by the interface (`i18n.test.ts` checks
  `AI_ERROR_CODES`).
