import { requireSettingsManager } from "@/lib/auth/settings-access";
import { requireSettingsJsonMutation, settingsFailure } from "@/lib/auth/settings-response";
import { createCompanyProfileRepository } from "@/lib/company-profile/create-repository";
import { defaultPdfTypography, pdfTypographySchema } from "@/lib/documents/pdf-typography";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await requireSettingsManager();
    const profile = await createCompanyProfileRepository().load();
    return Response.json(
      { typography: profile.pdfTypography ?? defaultPdfTypography },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return settingsFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireSettingsManager();
    requireSettingsJsonMutation(request);
    const parsed = pdfTypographySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "PDF_TYPOGRAPHY_INVALID" }, { status: 400 });
    const profile = await createCompanyProfileRepository().setPdfTypography(parsed.data);
    return Response.json(
      { typography: profile.pdfTypography ?? defaultPdfTypography },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return settingsFailure(error);
  }
}
