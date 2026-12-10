import { NextResponse, type NextRequest } from "next/server";
import { authenticate } from "@/app/lib/backend";
import { isApproximatelyInYangon, pickYangonTownship } from "@/app/lib/delivery-country";
import { checkSharedRateLimit } from "@/app/lib/rate-limit";
import { handleRouteError } from "@/app/lib/errors";
import { readJsonBody } from "@/app/lib/request";
import { z } from "zod";

const coordinates = z.object({ latitude: z.number(), longitude: z.number() }).strict();

type NominatimResult = {
  display_name?: string;
  address?: Record<string, string | undefined>;
};


/** Fields OpenStreetMap may put a township name in, most specific first. */
function townshipCandidates(address: Record<string, string | undefined>) {
  return [
    address.city_district,
    address.town,
    address.suburb,
    address.municipality,
    address.neighbourhood,
    address.village,
    address.county,
    address.city,
  ];
}

async function reverseLookup(latitude: number, longitude: number): Promise<NominatimResult> {
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("zoom", "18");
  // Nominatim may ignore Accept-Language for Myanmar unless the preference
  // is also explicit in the query. English township names match the values
  // in our Yangon selector; road/ward names still fall back to local data.
  url.searchParams.set("accept-language", "en");
  const response = await fetch(url, {
    headers: { "User-Agent": "AphroditeMyanmar/1.0 (delivery address autofill)", "Accept-Language": "en,my;q=0.8" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Reverse geocoding failed: ${response.status}`);
  return (await response.json()) as NominatimResult;
}

export async function POST(request: NextRequest) {
  try {
    const user = await authenticate(request);
    const pin = coordinates.safeParse(await readJsonBody(request));
    if (!pin.success || !isApproximatelyInYangon(pin.data.latitude, pin.data.longitude)) {
      return NextResponse.json({ error: "Place the pin inside Yangon Region." }, { status: 400 });
    }

    if (!await checkSharedRateLimit(request, "geocode", { identity: user.id }) ||
        !await checkSharedRateLimit(request, "geocode-provider", { global: true, limit: 1, windowSeconds: 1 })) {
      return NextResponse.json({ error: "Address lookup is busy. Enter the recipient’s address manually or try again shortly." }, { status: 429 });
    }

    const result = await reverseLookup(pin.data.latitude, pin.data.longitude);
    const address = result.address ?? {};
    const township = pickYangonTownship(townshipCandidates(address)) ?? null;
    const street = [address.road, address.neighbourhood, address.quarter, address.village]
      .filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index)
      .join(", ");
    return NextResponse.json({
      address: {
        address_line2: street || null,
        township,
        postal_code: address.postcode ?? null,
        formatted: result.display_name ?? null,
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return handleRouteError("geocode.reverse", error);
  }
}
