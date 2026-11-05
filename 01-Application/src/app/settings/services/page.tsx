import {requirePageAccess} from '@/server/staff-access-http/page-access';
import {ServiceCatalogWorkspace} from '@/service-pricing/service-catalog-workspace';
export default async function ServiceCatalogPage(){await requirePageAccess('catalog:read');return <ServiceCatalogWorkspace/>;}
