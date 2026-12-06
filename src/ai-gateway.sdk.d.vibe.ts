export type ChatRequest = {
    model: string;
    messages: {
        role: "user" | "assistant";
        content: string;
    }[];
};
export type Completion = {
    text: string;
};
export type ChatChunk = {
    delta: string;
};
export type Embedding = {
    embedding: number[];
};
export type RateLimited = {
    message: string;
};
import * as __S from "./runtime.js";
export { SdkError } from "./runtime.js";
export type ClientError = __S.Failure | __S.SdkError<"RateLimited", 429, RateLimited>;
/** @throws {never} */
export declare function createEffectClient(o?: __S.Options): {
    chat: {
        complete: (i: {
            body: ChatRequest;
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => import("effect/Effect").Effect<Completion, __S.Failure | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
        streamChat: (i: {
            body: ChatRequest;
        } & {
            signal?: AbortSignal;
        }) => import("effect/Stream").Stream<ChatChunk, __S.Failure | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
    };
    embeddings: {
        create: (i: {
            body: {
                model: string;
                input: string;
            };
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => import("effect/Effect").Effect<Embedding, __S.Failure | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
    };
};
/** @throws {never} */
export declare function createClient(o?: __S.Options): {
    chat: {
        complete: (input: {
            body: ChatRequest;
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<Completion>;
        streamChat: (input: {
            body: ChatRequest;
        } & {
            signal?: AbortSignal;
        }) => AsyncIterable<ChatChunk>;
    };
    embeddings: {
        create: (input: {
            body: {
                model: string;
                input: string;
            };
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<Embedding>;
    };
};
