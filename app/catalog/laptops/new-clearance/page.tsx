import CategoryCatalogPage from "../../../components/CategoryCatalogPage";
import { laptopCategories } from "../../../lib/catalog";

export const metadata = {
  title: `${laptopCategories["new-clearance"].title} | Aphrodite Store`,
};

export default function LaptopCategoryPage() {
  return <CategoryCatalogPage section="Laptops" laptopCategory="new-clearance" />;
}
