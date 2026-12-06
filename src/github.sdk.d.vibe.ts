import { Effect } from "effect";
export type Issue = {
    number: number;
    title: string;
    state: "open" | "closed";
};
export type IssueList = {
    items: Issue[];
    nextCursor?: string | null;
};
export type Release = {
    id: number;
    tag_name: string;
};
export type NotFound = {
    message: string;
};
export type RateLimited = {
    message: string;
};
import * as __S from "./runtime.js";
export { SdkError } from "./runtime.js";
export type ClientError = __S.Failure | __S.SdkError<"NotFound", 404, NotFound> | __S.SdkError<"RateLimited", 429, RateLimited>;
/** @throws {never} */
export declare function createEffectClient(o?: __S.Options): {
    issues: {
        list: (i: {
            path: {
                owner: string;
                repo: string;
            };
            query?: {
                state?: "open" | "closed";
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => Effect.Effect<IssueList, __S.Failure | __S.SdkError<"NotFound", 404, NotFound> | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
        listAll: (i: {
            path: {
                owner: string;
                repo: string;
            };
            query?: {
                state?: "open" | "closed";
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => import("effect/Stream").Stream<Issue, __S.Failure | __S.SdkError<"Decode", 0, string> | __S.SdkError<"NotFound", 404, NotFound> | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
        watch: (i: {
            path: {
                owner: string;
                repo: string;
            };
        } & {
            signal?: AbortSignal;
        }) => import("effect/Stream").Stream<Issue, __S.Failure, import("effect/http/HttpClient").HttpClient>;
    };
    releases: {
        get: (i: {
            path: {
                owner: string;
                repo: string;
                id: number;
            };
        } & {
            signal?: AbortSignal;
        }) => Effect.Effect<Release, __S.Failure | __S.SdkError<"NotFound", 404, NotFound>, import("effect/http/HttpClient").HttpClient>;
        listAll: (i: {
            path: {
                owner: string;
                repo: string;
            };
            query?: {
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => import("effect/Stream").Stream<Release, __S.Failure | __S.SdkError<"Decode", 0, string>, import("effect/http/HttpClient").HttpClient>;
    };
};
/** @throws {never} */
export declare function createClient(o?: __S.Options): {
    issues: {
        list: (input: {
            path: {
                owner: string;
                repo: string;
            };
            query?: {
                state?: "open" | "closed";
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<IssueList>;
        listAll: (input: {
            path: {
                owner: string;
                repo: string;
            };
            query?: {
                state?: "open" | "closed";
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => AsyncIterable<Issue>;
        watch: (input: {
            path: {
                owner: string;
                repo: string;
            };
        } & {
            signal?: AbortSignal;
        }) => AsyncIterable<Issue>;
    };
    releases: {
        get: (input: {
            path: {
                owner: string;
                repo: string;
                id: number;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<Release>;
        listAll: (input: {
            path: {
                owner: string;
                repo: string;
            };
            query?: {
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => AsyncIterable<Release>;
    };
};
