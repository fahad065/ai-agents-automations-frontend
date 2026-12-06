import { Suspense } from "react";
import { ServiceDetailPage } from "@/components/dashboard/service-detail-page";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      <ServiceDetailPage id={id} />
    </Suspense>
  );
}
