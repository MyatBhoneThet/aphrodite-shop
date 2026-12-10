import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Delivery area — Aphrodite Myanmar",
  description: "Check delivery for the recipient’s Yangon address at checkout.",
};

export default function DeliveryAreaPage() {
  return (
    <main className="mx-auto max-w-xl px-5 py-12">
      <Link href="/" className="text-sm font-semibold text-red-700">Back to store</Link>
      <h1 className="mt-5 text-3xl font-bold">Delivery area</h1>
      <p className="mt-4 text-zinc-700">Enter the recipient’s address at checkout to check delivery. You can add a map pin to help the courier find the entrance.</p>
      <Link href="/cart" className="mt-6 inline-flex rounded-full bg-red-600 px-5 py-3 font-semibold text-white">Go to cart</Link>
    </main>
  );
}
