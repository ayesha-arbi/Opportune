import { NextResponse } from "next/server";
import {
  getAuthenticatedUser,
  UnauthorizedError,
} from "@/lib/supabase/server";
import { isOpportunityType } from "@/lib/utils";
import type { Opportunity } from "@/types/database";

export const dynamic = "force-dynamic";

const MAX_LIMIT = 60;
const DEFAULT_LIMIT = 24;

/** Strip characters that would break PostgREST .or() filter syntax. */
function sanitizeSearch(value: string): string {
  return value.replace(/[%(),.\\]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * GET /api/opportunities?q=&type=&remote=&window=&sort=&offset=
 * Browse/filter the opportunities table. Readable by any authenticated user
 * under RLS; writes stay server-side (scraper / chat tools).
 */
export async function GET(req: Request) {
  try {
    const { supabase } = await getAuthenticatedUser(req);
    const params = new URL(req.url).searchParams;

    const q = sanitizeSearch(params.get("q") ?? "").slice(0, 120);
    const typeParam = params.get("type");
    const type = isOpportunityType(typeParam) ? typeParam : null;
    const remote = params.get("remote") === "true";
    const windowParam = params.get("window") ?? "upcoming";
    const sort = params.get("sort") === "newest" ? "newest" : "deadline";
    const offset = Math.max(0, Number(params.get("offset")) || 0);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Number(params.get("limit")) || DEFAULT_LIMIT),
    );

    let query = supabase
      .from("opportunities")
      .select("*", { count: "exact" })
      .eq("is_active", true);

    if (q) {
      const pattern = `%${q}%`;
      query = query.or(
        `title.ilike.${pattern},description.ilike.${pattern},organizer.ilike.${pattern}`,
      );
    }
    if (type) query = query.eq("type", type);
    if (remote) query = query.eq("is_remote", true);

    const nowIso = new Date().toISOString();
    if (windowParam === "upcoming") {
      query = query.or(`deadline.is.null,deadline.gte.${nowIso}`);
    } else if (windowParam === "past") {
      query = query.lt("deadline", nowIso);
    }

    query =
      sort === "newest"
        ? query.order("created_at", { ascending: false })
        : query.order("deadline", { ascending: true, nullsFirst: false });

    const { data, error, count } = await query.range(offset, offset + limit - 1);
    if (error) throw new Error(error.message);

    return NextResponse.json({
      items: (data ?? []) as Opportunity[],
      total: count ?? 0,
      offset,
      limit,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error("[opportunities] GET failed:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load opportunities",
      },
      { status: 500 },
    );
  }
}
