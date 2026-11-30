import type { Metadata } from "next";
import CategoryCatalogPage from "../../components/CategoryCatalogPage";
import { CATALOG_SECTION_DETAILS } from "../../lib/catalog";

const { title, description } = CATALOG_SECTION_DETAILS.Laptops;

export const metadata: Metadata = {
  title: `${title} | Aphrodite Store`,
  description,
};

export default function LaptopsCatalogPage() {
  return <CategoryCatalogPage section="Laptops" />;
}
