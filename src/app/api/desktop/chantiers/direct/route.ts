import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { createDirectChantier, createDirectChantierSchema } from "@/lib/chantiers/create-direct";
import { createClientsRepository } from "@/lib/clients/create-repository";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const context = await requireModuleRequestContext("chantiers", "WRITE");
    await requireModuleRequestContext("clients", "READ");
    const input = createDirectChantierSchema.parse(await request.json());
    const clients = await (await createClientsRepository()).load();
    const client = clients.clients.find((item) => item.id === input.clientId && !item.isArchived);
    if (!client) throw new Error("CHANTIER_CLIENT_NOT_FOUND");
    const result = await createChantiersRepository(context).mutate((payload) =>
      createDirectChantier(payload, input, client, context.user.displayName),
    );
    return NextResponse.json({ chantierId: result.focusChantierId }, { status: 201 });
  } catch (error) {
    const code =
      error instanceof ZodError || error instanceof SyntaxError
        ? "CHANTIER_CREATE_INVALID"
        : error instanceof Error
          ? error.message
          : "CHANTIER_CREATE_FAILED";
    const status =
      desktopRequestErrorStatus(code) ??
      (code === "CHANTIER_CLIENT_NOT_FOUND"
        ? 404
        : code === "CHANTIERS_LOCKED"
          ? 423
          : code.includes("CONFLICT")
            ? 409
            : code === "CHANTIER_CREATE_INVALID"
              ? 400
              : 500);
    return NextResponse.json(
      { error: status === 500 ? "CHANTIER_CREATE_FAILED" : code },
      { status },
    );
  }
}
