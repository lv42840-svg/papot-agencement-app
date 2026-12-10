import { z } from "zod";
import { requireSettingsManager } from "@/lib/auth/settings-access";
import {
  requireSettingsJsonMutation,
  settingsFailure,
  settingsJson,
} from "@/lib/auth/settings-response";
import { billingTitlesSchema } from "@/lib/billing/domain";
import { createBillingRepository } from "@/lib/billing/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ invoiceTitles: billingTitlesSchema }).strict();

export async function GET() {
  try {
    await requireSettingsManager();
    return settingsJson({ invoiceTitles: (await createBillingRepository().load()).invoiceTitles });
  } catch (error) {
    return settingsFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireSettingsManager();
    requireSettingsJsonMutation(request);
    const { invoiceTitles } = schema.parse(await request.json().catch(() => null));
    const saved = await createBillingRepository().mutate((current) => ({
      ...current,
      invoiceTitles,
    }));
    return settingsJson({ invoiceTitles: saved.invoiceTitles });
  } catch (error) {
    return settingsFailure(error);
  }
}
