import { Effect } from "effect";
export type Charge = {
    id: string;
    amount: number;
    currency: string;
};
export type Refund = {
    id: string;
    charge: string;
};
export type Declined = {
    message: string;
};
export type NotFound = {
    message: string;
};
export type RateLimited = {
    message: string;
};
import * as __S from "./runtime.js";
export { SdkError } from "./runtime.js";
export type ClientError = __S.Failure | __S.SdkError<"Declined", 402, Declined> | __S.SdkError<"RateLimited", 429, RateLimited> | __S.SdkError<"NotFound", 404, NotFound>;
/** @throws {never} */
export declare function createEffectClient(o?: __S.Options): {
    charges: {
        create: (i: {
            body: {
                amount: number;
                currency: string;
            };
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => Effect.Effect<Charge, __S.Failure | __S.SdkError<"Declined", 402, Declined> | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
        get: (i: {
            path: {
                id: string;
            };
        } & {
            signal?: AbortSignal;
        }) => Effect.Effect<Charge, __S.Failure | __S.SdkError<"NotFound", 404, NotFound> | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
        listAll: (i: {
            query?: {
                limit?: number;
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => import("effect/Stream").Stream<Charge, __S.Failure | __S.SdkError<"Decode", 0, string> | __S.SdkError<"RateLimited", 429, RateLimited>, import("effect/http/HttpClient").HttpClient>;
    };
    refunds: {
        create: (i: {
            body: {
                charge: string;
            };
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => Effect.Effect<Refund, __S.Failure | __S.SdkError<"NotFound", 404, NotFound>, import("effect/http/HttpClient").HttpClient>;
    };
};
/** @throws {never} */
export declare function createClient(o?: __S.Options): {
    charges: {
        create: (input: {
            body: {
                amount: number;
                currency: string;
            };
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<Charge>;
        get: (input: {
            path: {
                id: string;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<Charge>;
        listAll: (input: {
            query?: {
                limit?: number;
                cursor?: string;
            };
        } & {
            signal?: AbortSignal;
        }) => AsyncIterable<Charge>;
    };
    refunds: {
        create: (input: {
            body: {
                charge: string;
            };
            headers: {
                "Idempotency-Key": string;
            };
        } & {
            signal?: AbortSignal;
        }) => Promise<Refund>;
    };
};
