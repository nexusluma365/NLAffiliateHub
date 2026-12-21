import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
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
const DashMarketplace = lazy(() => import('./pages/dashboard/DashMarketplace'));
const MyProducts = lazy(() => import('./pages/dashboard/MyProducts'));
const PromotionCenter = lazy(() => import('./pages/dashboard/PromotionCenter'));
const Analytics = lazy(() => import('./pages/dashboard/Analytics'));
const Commissions = lazy(() => import('./pages/dashboard/Commissions'));
const Profile = lazy(() => import('./pages/dashboard/Profile'));
const Payouts = lazy(() => import('./pages/dashboard/Payouts'));
const RecoverDownloads = lazy(() => import('./pages/customer/RecoverDownloads'));
const AccessDownload = lazy(() => import('./pages/customer/OrderDownload').then((m) => ({ default: m.AccessDownload })));
const CheckoutUnavailable = lazy(() => import('./pages/customer/CheckoutUnavailable'));
const Resources = lazy(() => import('./pages/dashboard/Resources'));
const AdminOverview = lazy(() => import('./pages/admin/AdminOverview'));
const AdminProducts = lazy(() => import('./pages/admin/AdminProducts'));
const ProductEditor = lazy(() => import('./pages/admin/ProductEditor'));
const QuickProduct = lazy(() => import('./pages/admin/QuickProduct'));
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
const CheckoutSuccess = lazy(() => import('./pages/customer/CheckoutSuccess'));
const CheckoutCancel = lazy(() => import('./pages/customer/CheckoutCancel'));
const OrderDownload = lazy(() => import('./pages/customer/OrderDownload'));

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
          <Route path="/dashboard/marketplace" element={<DashMarketplace />} />
          <Route path="/dashboard/my-products" element={<MyProducts />} />
          <Route path="/dashboard/product/:id" element={<PromotionCenter />} />
          <Route path="/dashboard/analytics" element={<Analytics />} />
          <Route path="/dashboard/commissions" element={<Commissions />} />
          <Route path="/dashboard/payouts" element={<Payouts />} />
          <Route path="/dashboard/profile" element={<Profile />} />
          <Route path="/dashboard/resources" element={<Resources />} />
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
        </Route>
      </Route>
    </Routes>
    </>
  );
}
