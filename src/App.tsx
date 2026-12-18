import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from './components/ui';
import { AdminLayout, DashboardLayout, PublicFrame, PublicLayout, RequireRole, ScrollManager } from './components/layouts';
import { AuthLayout } from './components/AuthLayout';
import { useAdminShortcut } from './lib/adminShortcut';
import Home from './pages/public/Home';
const Marketplace = lazy(() => import('./pages/public/Marketplace'));
const ProductDetail = lazy(() => import('./pages/public/ProductDetail'));
const Offer = lazy(() => import('./pages/public/Offer'));
const Signup = lazy(() => import('./pages/public/Signup'));
const Login = lazy(() => import('./pages/public/Login'));
const ForgotPassword = lazy(() => import('./pages/public/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/public/ResetPassword'));
const AdminLogin = lazy(() => import('./pages/public/AdminLogin'));
const Contact = lazy(() => import('./pages/public/Contact'));
const Terms = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.Terms })));
const Privacy = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.Privacy })));
const AffiliateAgreement = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.AffiliateAgreement })));
const RefundPolicy = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.RefundPolicy })));
const NotFound = lazy(() => import('./pages/public/NotFound'));
const Overview = lazy(() => import('./pages/dashboard/Overview'));
const MyProducts = lazy(() => import('./pages/dashboard/MyProducts'));
const PromotionCenter = lazy(() => import('./pages/dashboard/PromotionCenter'));
const Earnings = lazy(() => import('./pages/dashboard/Earnings'));
const Settings = lazy(() => import('./pages/dashboard/Settings'));
const RecoverDownloads = lazy(() => import('./pages/customer/RecoverDownloads'));
const AccessDownload = lazy(() => import('./pages/customer/OrderDownload').then((m) => ({ default: m.AccessDownload })));
const CheckoutUnavailable = lazy(() => import('./pages/customer/CheckoutUnavailable'));
const AdminOverview = lazy(() => import('./pages/admin/AdminOverview'));
const AdminProducts = lazy(() => import('./pages/admin/AdminProducts'));
const ProductEditor = lazy(() => import('./pages/admin/ProductEditor'));
const AdminAffiliates = lazy(() => import('./pages/admin/AdminAffiliates'));
const AdminCommissions = lazy(() => import('./pages/admin/AdminCommissions'));
const AdminOrders = lazy(() => import('./pages/admin/AdminOrders'));
const AdminCustomers = lazy(() => import('./pages/admin/AdminCustomers'));
const AdminAnalytics = lazy(() => import('./pages/admin/AdminAnalytics'));
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings'));
const AdminAuditLogs = lazy(() => import('./pages/admin/AdminAuditLogs'));
const AdminPayouts = lazy(() => import('./pages/admin/AdminPayouts'));
const AdminIntegrations = lazy(() => import('./pages/admin/AdminIntegrations'));
const AdminHealth = lazy(() => import('./pages/admin/AdminHealth'));
const AdminSalesPages = lazy(() => import('./pages/admin/AdminSalesPages'));
const QuickProduct = lazy(() => import('./pages/admin/QuickProduct'));
const CheckoutSuccess = lazy(() => import('./pages/customer/CheckoutSuccess'));
const CheckoutCancel = lazy(() => import('./pages/customer/CheckoutCancel'));
const OrderDownload = lazy(() => import('./pages/customer/OrderDownload'));

/** Old dashboard URLs (emails already sent, Stripe return links, bookmarks) keep working. */
function Moved({ to, hash = '' }: { to: string; hash?: string }) {
  const { search, hash: h } = useLocation();
  return <Navigate to={`${to}${search}${h || hash}`} replace />;
}

export default function App() {
  useAdminShortcut();
  return (
    <>
    <ScrollManager />
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Home />} />
        <Route element={<PublicFrame />}>
          <Route path="/offer/:slug" element={<Offer />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/affiliate-agreement" element={<AffiliateAgreement />} />
          <Route path="/refund-policy" element={<RefundPolicy />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/checkout/success" element={<CheckoutSuccess />} />
          <Route path="/checkout/cancel" element={<CheckoutCancel />} />
          <Route path="/order/:id/download" element={<OrderDownload />} />
          <Route path="/order/recover" element={<RecoverDownloads />} />
          <Route path="/access" element={<AccessDownload />} />
          <Route path="/checkout/unavailable" element={<CheckoutUnavailable />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="/marketplace" element={<Marketplace />} />
        <Route path="/marketplace/:slug" element={<ProductDetail />} />
      </Route>

      {/* Account pages: light layout matching the dashboards */}
      <Route element={<AuthLayout />}>
        <Route path="/affiliate/signup" element={<Signup />} />
        <Route path="/affiliate/login" element={<Login />} />
        <Route path="/affiliate/forgot-password" element={<ForgotPassword />} />
        <Route path="/affiliate/reset-password" element={<ResetPassword />} />
        <Route path="/admin/login" element={<AdminLogin />} />
      </Route>

      <Route element={<RequireRole role="affiliate" />}>
        <Route element={<Suspense fallback={<Spinner />}><DashboardLayout /></Suspense>}>
          <Route path="/dashboard" element={<Overview />} />
          <Route path="/dashboard/my-products" element={<MyProducts />} />
          <Route path="/dashboard/product/:id" element={<PromotionCenter />} />
          <Route path="/dashboard/earnings" element={<Earnings />} />
          <Route path="/dashboard/settings" element={<Settings />} />
          {/* Legacy URLs */}
          <Route path="/dashboard/marketplace" element={<Moved to="/dashboard/my-products" hash="#choose" />} />
          <Route path="/dashboard/resources" element={<Moved to="/dashboard/my-products" />} />
          <Route path="/dashboard/analytics" element={<Moved to="/dashboard" />} />
          <Route path="/dashboard/commissions" element={<Moved to="/dashboard/earnings" />} />
          <Route path="/dashboard/payouts" element={<Moved to="/dashboard/settings" hash="#payouts" />} />
          <Route path="/dashboard/profile" element={<Moved to="/dashboard/settings" />} />
        </Route>
      </Route>

      <Route element={<RequireRole role="admin" />}>
        <Route element={<Suspense fallback={<Spinner />}><AdminLayout /></Suspense>}>
          <Route path="/admin" element={<AdminOverview />} />
          <Route path="/admin/products" element={<AdminProducts />} />
          <Route path="/admin/products/new" element={<QuickProduct />} />
          <Route path="/admin/products/new/advanced" element={<ProductEditor />} />
          <Route path="/admin/products/:id/edit" element={<ProductEditor />} />
          <Route path="/admin/affiliates" element={<AdminAffiliates />} />
          <Route path="/admin/commissions" element={<AdminCommissions />} />
          <Route path="/admin/orders" element={<AdminOrders />} />
          <Route path="/admin/customers" element={<AdminCustomers />} />
          <Route path="/admin/analytics" element={<AdminAnalytics />} />
          <Route path="/admin/settings" element={<AdminSettings />} />
          <Route path="/admin/audit-logs" element={<AdminAuditLogs />} />
          <Route path="/admin/payouts" element={<AdminPayouts />} />
          <Route path="/admin/integrations" element={<AdminIntegrations />} />
          <Route path="/admin/health" element={<AdminHealth />} />
          <Route path="/admin/sales-pages" element={<AdminSalesPages />} />
        </Route>
      </Route>
    </Routes>
    </>
  );
}
