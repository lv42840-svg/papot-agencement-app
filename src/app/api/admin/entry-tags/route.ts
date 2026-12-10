import { requireSettingsManager } from "@/lib/auth/settings-access";
import {
  requireSettingsJsonMutation,
  settingsFailure,
  settingsJson,
} from "@/lib/auth/settings-response";
import { createEntriesRepository } from "@/lib/entries/create-repository";
import { entriesMutationSchema } from "@/lib/entries/mutations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireSettingsManager();
    const repository = await createEntriesRepository();
    return settingsJson({ tags: (await repository.load()).tags });
  } catch (error) {
    return settingsFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSettingsManager();
    requireSettingsJsonMutation(request);
    const input = entriesMutationSchema.parse(await request.json().catch(() => null));
    if (input.action !== "tagAdd" && input.action !== "tagUpdate" && input.action !== "tagMove") {
      return settingsJson({ error: "SETTINGS_REQUEST_INVALID" }, 400);
    }
    const repository = await createEntriesRepository();
    const result = await repository.mutate(input, {
      userId: user.id,
      displayName: user.displayName,
      canManageTags: true,
    });
    return settingsJson({ tags: result.payload.tags });
  } catch (error) {
    return settingsFailure(error);
  }
}
