import { z } from "zod";
import { requireSettingsManager } from "@/lib/auth/settings-access";
import {
  requireSettingsJsonMutation,
  settingsFailure,
  settingsJson,
} from "@/lib/auth/settings-response";
import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import { hourlyRateCentsSchema } from "@/lib/intercompany/domain";
import { readIntercompanyHourlyRate, setIntercompanyHourlyRate } from "@/lib/intercompany/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ hourlyRateCents: hourlyRateCentsSchema }).strict();

export async function GET() {
  try {
    await requireSettingsManager();
    if (!sharedIntercompanyAvailable()) throw new Error("INTERCOMPANY_UNAVAILABLE");
    return settingsJson({ hourlyRateCents: await readIntercompanyHourlyRate() });
  } catch (error) {
    return settingsFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireSettingsManager();
    requireSettingsJsonMutation(request);
    if (!sharedIntercompanyAvailable()) throw new Error("INTERCOMPANY_UNAVAILABLE");
    const { hourlyRateCents } = schema.parse(await request.json().catch(() => null));
    await setIntercompanyHourlyRate(hourlyRateCents);
    return settingsJson({ hourlyRateCents });
  } catch (error) {
    return settingsFailure(error);
  }
}
