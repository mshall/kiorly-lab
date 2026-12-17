import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { DeployVersionBanner } from "@/components/deploy-version-banner";
import { AppShell } from "@/components/AppShell";
import { Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { ForgotPasswordPage, ResetPasswordPage } from "@/features/auth/PasswordPages";
import { AuthCallback } from "@/features/auth/AuthCallback";
import { MfaRequired } from "@/features/auth/MfaRequired";
import { OnboardingPage } from "@/features/auth/OnboardingPage";

const OrdersPage = lazy(() => import("@/features/orders/OrdersPage").then((m) => ({ default: m.OrdersPage })));
const NewOrderPage = lazy(() => import("@/features/orders/NewOrderPage").then((m) => ({ default: m.NewOrderPage })));
const OrderDetailPage = lazy(() => import("@/features/orders/OrderDetailPage").then((m) => ({ default: m.OrderDetailPage })));
const AccessioningPage = lazy(() => import("@/features/specimens/AccessioningPage").then((m) => ({ default: m.AccessioningPage })));
const WorklistPage = lazy(() => import("@/features/results/WorklistPage").then((m) => ({ default: m.WorklistPage })));
const ValidationPage = lazy(() => import("@/features/results/ValidationPage").then((m) => ({ default: m.ValidationPage })));
const QcPage = lazy(() => import("@/features/qc/QcPage").then((m) => ({ default: m.QcPage })));
const ReleasePage = lazy(() => import("@/features/release/ReleasePage").then((m) => ({ default: m.ReleasePage })));
const CriticalPage = lazy(() => import("@/features/release/CriticalPage").then((m) => ({ default: m.CriticalPage })));
const BillingPage = lazy(() => import("@/features/billing/BillingPage").then((m) => ({ default: m.BillingPage })));
const ReportsPage = lazy(() => import("@/features/reports/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const CataloguePage = lazy(() => import("@/features/catalogue/CataloguePage").then((m) => ({ default: m.CataloguePage })));
const MarketplaceFrontDoor = lazy(() => import("@/features/kiorly/KiorlyFrontDoor").then((m) => ({ default: m.KiorlyFrontDoor })));
const MarketplaceConnectPage = lazy(() => import("@/features/kiorly/KiorlyConnectPage").then((m) => ({ default: m.KiorlyConnectPage })));
const GrowthPage = lazy(() => import("@/features/growth/GrowthPage").then((m) => ({ default: m.GrowthPage })));
const PlanPage = lazy(() => import("@/features/subscription/PlanPage").then((m) => ({ default: m.Plan })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const PatientsPage = lazy(() => import("@/features/patients/PatientsPage").then((m) => ({ default: m.PatientsPage })));
const PatientProfilePage = lazy(() => import("@/features/patients/PatientProfilePage").then((m) => ({ default: m.PatientProfilePage })));
const ReferrersPage = lazy(() => import("@/features/referrers/ReferrersPage").then((m) => ({ default: m.ReferrersPage })));
const ReceptionPage = lazy(() => import("@/features/reception/ReceptionPage").then((m) => ({ default: m.ReceptionPage })));
const QueueBoardPage = lazy(() => import("@/features/reception/QueueBoardPage").then((m) => ({ default: m.QueueBoardPage })));
const StoragePage = lazy(() => import("@/features/preanalytics/StoragePage").then((m) => ({ default: m.StoragePage })));
const MicrobiologyPage = lazy(() => import("@/features/micro/MicrobiologyPage").then((m) => ({ default: m.MicrobiologyPage })));
const QualityPage = lazy(() => import("@/features/quality/QualityPage").then((m) => ({ default: m.QualityPage })));
const InventoryPage = lazy(() => import("@/features/inventory/InventoryPage").then((m) => ({ default: m.InventoryPage })));
const CommandCenterPage = lazy(() => import("@/features/finance/CommandCenterPage").then((m) => ({ default: m.CommandCenterPage })));
const FinancePage = lazy(() => import("@/features/finance/FinancePage").then((m) => ({ default: m.FinancePage })));
const InsurancePage = lazy(() => import("@/features/insurance/InsurancePage").then((m) => ({ default: m.InsurancePage })));
const AnalyticsPage = lazy(() => import("@/features/analytics/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage })));
const ControlTowerPage = lazy(() => import("@/features/control-tower/ControlTowerPage").then((m) => ({ default: m.ControlTowerPage })));
const PassportPortalPage = lazy(() => import("@/features/passport-portal/PassportPortalPage").then((m) => ({ default: m.PassportPortalPage })));
const DoctorPortalPage = lazy(() => import("@/features/portal/DoctorPortalPage").then((m) => ({ default: m.DoctorPortalPage })));
const VerifyReportPage = lazy(() => import("@/features/portal/DoctorPortalPage").then((m) => ({ default: m.VerifyReportPage })));
const PhlebApp = lazy(() => import("@/features/phleb/PhlebApp").then((m) => ({ default: m.PhlebApp })));
const SupplierOrderPage = lazy(() => import("@/features/inventory/SupplierOrderPage").then((m) => ({ default: m.SupplierOrderPage })));
const PublicReportPage = lazy(() => import("@/features/release/PublicReportPage").then((m) => ({ default: m.PublicReportPage })));
const CompliancePage = lazy(() => import("@/features/lx/CompliancePage").then((m) => ({ default: m.CompliancePage })));
const NetworkPage = lazy(() => import("@/features/lx/NetworkPage").then((m) => ({ default: m.NetworkPage })));
const CriticalFallbackPage = lazy(() => import("@/features/lx/CriticalFallbackPage").then((m) => ({ default: m.CriticalFallbackPage })));
const DevicesPage = lazy(() => import("@/features/lx/DevicesPage").then((m) => ({ default: m.DevicesPage })));
const IntakePage = lazy(() => import("@/features/lx/IntakePage").then((m) => ({ default: m.IntakePage })));
const RevocationsPage = lazy(() => import("@/features/lx/RevocationsPage").then((m) => ({ default: m.RevocationsPage })));
const SpecimenExceptionsPage = lazy(() => import("@/features/lx/SpecimenExceptionsPage").then((m) => ({ default: m.SpecimenExceptionsPage })));
const KpiPage = lazy(() => import("@/features/lx/KpiPage").then((m) => ({ default: m.KpiPage })));
const StorefrontPage = lazy(() => import("@/features/lx/StorefrontPage").then((m) => ({ default: m.StorefrontPage })));
const PublicStorefrontPage = lazy(() => import("@/features/lx/StorefrontPage").then((m) => ({ default: m.PublicStorefrontPage })));
const InboxPage = lazy(() => import("@/features/lx/InboxPage").then((m) => ({ default: m.InboxPage })));
const FhirPage = lazy(() => import("@/features/lx/FhirPage").then((m) => ({ default: m.FhirPage })));
const ProcurementPage = lazy(() => import("@/features/lx/ProcurementPage").then((m) => ({ default: m.ProcurementPage })));
const ChainAccountingPage = lazy(() => import("@/features/lx/ChainAccountingPage").then((m) => ({ default: m.ChainAccountingPage })));
const ConsolidatedPage = lazy(() => import("@/features/lx/ConsolidatedPage").then((m) => ({ default: m.ConsolidatedPage })));
const InventoryExtrasPage = lazy(() => import("@/features/lx/InventoryExtrasPage").then((m) => ({ default: m.InventoryExtrasPage })));
const QualityExtrasPage = lazy(() => import("@/features/lx/QualityExtrasPage").then((m) => ({ default: m.QualityExtrasPage })));

function Private({ children }: { children: React.ReactNode }) {
  const { token, loading, mfaRequired } = useAuth();
  if (!token) return <Navigate to="/login" replace />;
  if (mfaRequired) return <MfaRequired />;
  if (loading) return <div className="p-8"><Spinner /></div>;
  return <>{children}</>;
}

export function App() {
  return (
    <Suspense fallback={<div className="p-8"><Spinner /></div>}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/r/:token" element={<PublicReportPage />} />
        <Route path="/supplier-orders/:token" element={<SupplierOrderPage />} />
        <Route path="/portal/:token" element={<DoctorPortalPage />} />
        <Route path="/s/:slug" element={<PublicStorefrontPage />} />
        <Route path="/p/:slug" element={<PassportPortalPage />} />
        <Route path="/verify" element={<VerifyReportPage />} />
        <Route path="/verify/:id" element={<VerifyReportPage />} />
        <Route path="/queue-board" element={<Private><QueueBoardPage /></Private>} />
        <Route path="/phleb" element={<Private><PhlebApp /></Private>} />
        <Route element={<Private><AppShell /></Private>}>
          <Route index element={<DashboardPage />} />
          <Route path="patients" element={<PatientsPage />} />
          <Route path="patients/:id" element={<PatientProfilePage />} />
          <Route path="referrers" element={<ReferrersPage />} />
          <Route path="reception" element={<ReceptionPage />} />
          <Route path="storage" element={<StoragePage />} />
          <Route path="microbiology" element={<MicrobiologyPage />} />
          <Route path="quality" element={<QualityPage />} />
          <Route path="inventory" element={<InventoryPage />} />
          <Route path="finance" element={<FinancePage />} />
          <Route path="insurance" element={<InsurancePage />} />
          <Route path="command-center" element={<CommandCenterPage />} />
          <Route path="growth" element={<GrowthPage />} />
          <Route path="analytics" element={<AnalyticsPage />} />
          <Route path="control-tower" element={<ControlTowerPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="orders/new" element={<NewOrderPage />} />
          <Route path="orders/:id" element={<OrderDetailPage />} />
          <Route path="accessioning" element={<AccessioningPage />} />
          <Route path="worklist" element={<WorklistPage />} />
          <Route path="validation" element={<ValidationPage />} />
          <Route path="qc" element={<QcPage />} />
          <Route path="release" element={<ReleasePage />} />
          <Route path="critical" element={<CriticalPage />} />
          <Route path="billing" element={<BillingPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="catalogue" element={<CataloguePage />} />
          <Route path="plan" element={<PlanPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="compliance" element={<CompliancePage />} />
          <Route path="network" element={<NetworkPage />} />
          <Route path="critical-fallback" element={<CriticalFallbackPage />} />
          <Route path="devices" element={<DevicesPage />} />
          <Route path="intake" element={<IntakePage />} />
          <Route path="revocations" element={<RevocationsPage />} />
          <Route path="specimen-exceptions" element={<SpecimenExceptionsPage />} />
          <Route path="kpi" element={<KpiPage />} />
          <Route path="storefront" element={<StorefrontPage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="consolidated" element={<ConsolidatedPage />} />
          <Route path="procurement" element={<ProcurementPage />} />
          <Route path="chain-accounting" element={<ChainAccountingPage />} />
          <Route path="fhir-export" element={<FhirPage />} />
          <Route path="inventory-extras" element={<InventoryExtrasPage />} />
          <Route path="quality-extras" element={<QualityExtrasPage />} />
          <Route path="kiorly-connect" element={<MarketplaceFrontDoor />} />
          <Route path="kiorly-connect/steps" element={<MarketplaceConnectPage />} />
          <Route path="kiorex-connect" element={<MarketplaceFrontDoor />} />
          <Route path="kiorex-connect/steps" element={<MarketplaceConnectPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <DeployVersionBanner />
    </Suspense>
  );
}
