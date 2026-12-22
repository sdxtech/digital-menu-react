import InventoryReceiveGoodsPage from './app/InventoryReceiveGoodsPage'
import InventoryImportPoPage from './app/InventoryImportPoPage'
import DashboardWorkspaceLayout from './app/DashboardWorkspaceLayout'
import SuperadminDashboardAccessPage from './app/SuperadminDashboardAccessPage'
import { useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { rolePathFor, type Role, useAuth } from './lib/auth'
import LoginPage from './app/LoginPage'
import MaintenancePage from './app/MaintenancePage'
import ForgotPasswordPage from './app/ForgotPasswordPage'
import ResetPasswordPage from './app/ResetPasswordPage'
import ChefLayout from './app/ChefLayout'
import ChefCreateMenu from './app/ChefCreateMenu'
import ChefRecipeDrafts from './app/ChefRecipeDrafts'
import ChefMenuProductionDrafts from './app/ChefMenuProductionDrafts'
import ChefAddRawMaterial from './app/ChefAddRawMaterial'
import ChefDashboard from './app/ChefDashboard'
import ChefMenuBank from './app/ChefMenuBank'
import ChefMenuCycle from './app/ChefMenuCycle'
import ChefRawMaterial from './app/ChefRawMaterial'
import ChefStoreRequest from './app/ChefStoreRequest'
import StorekeeperLayout from './app/StorekeeperLayout'
import StorekeeperPage from './app/StorekeeperPage'
import StorekeeperHistoryPage from './app/StorekeeperHistoryPage'
import StorekeeperInventoryPage from './app/StorekeeperInventoryPage'
import UnitManagerLayout from './app/UnitManagerLayout'
import UnitManagerMenuProductionRecordsPage from './app/UnitManagerMenuProductionRecordsPage'
import UnitManagerPage from './app/UnitManagerPage'
import FinanceControllerPage from './app/FinanceControllerPage'
import FinanceControllerLayout from './app/FinanceControllerLayout'
import CorporateChefLayout from './app/CorporateChefLayout'
import UnitManagerRecipeDataPage from './app/UnitManagerRecipeDataPage'
import ExecutiveLayout from './app/ExecutiveLayout'
import AdminSiteLayout from './app/AdminSiteLayout'
import AdminSiteMenuProductionPage from './app/AdminSiteMenuProductionPage'
import AdminSiteMenuProductionHistoryPage from './app/AdminSiteMenuProductionHistoryPage'
import SuperadminLayout from './app/SuperadminLayout'
import SuperadminApprovalCentersPage from './app/SuperadminApprovalCentersPage'
import SuperadminDashboardPage from './app/SuperadminDashboardPage'
import SuperadminAnalyticsPage from './app/SuperadminAnalyticsPage'
import SuperadminMenuManagementPage, {
  RecipeCalculator,
} from './app/SuperadminMenuManagementPage'
import SuperadminSitesPage from './app/SuperadminSitesPage'
import SuperadminRecipeBackupPage from './app/SuperadminRecipeBackupPage'
import SuperadminUsersPage from './app/SuperadminUsersPage'
import SuperadminClientManagementPage from './app/SuperadminClientManagementPage'
import SuperadminStoreRequestExportPage from './app/SuperadminStoreRequestExportPage'
import SuperadminStoreRequestPage from './app/SuperadminStoreRequestPage'
import SuperadminProductionForecastPage from './app/SuperadminProductionForecastPage'
import SuperadminAuditLogPage from './app/SuperadminAuditLogPage'
import { useRouteDocumentTitle } from './lib/document-title'
import ProfileView from './app/ProfileView'

// ➕ Safely import your new Security & Password View component
import SecurityView from './app/SecurityView'
import EulaGate from './components/EulaGate'
import SuperadminEulaPage from './app/SuperadminEulaPage'
import SuperadminUnitOfMeasuresPage from './app/SuperadminUnitOfMeasuresPage'

const RequireAuth = () => {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  return <EulaGate><Outlet /></EulaGate>
} 

const RequireRole = ({ role }: { role: Role }) => {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== role) return <Navigate to={rolePathFor(user.role)} replace />
  return <Outlet />
}

const RoleLanding = () => {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  return <Navigate to={rolePathFor(user.role)} replace />
}

const NotFound = () => (
  <div className="min-h-screen bg-primary-soft text-foreground">
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-xs text-muted">
        404
      </p>
      <h1 className="text-3xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted">
        Check the address or return to Quick View.
      </p>
    </div>
  </div>
)

function App() {
  useRouteDocumentTitle()
  const [isMaintenance, setIsMaintenance] = useState(false) // 🌟 Maintenance state anchor

  useEffect(() => {
    const handleMaintenanceActive = () => {
      setIsMaintenance(true)
    }

    // Bind event listener to intercept structural 503 broadcast flags
    window.addEventListener('maintenance-mode-active', handleMaintenanceActive)

    return () => {
      window.removeEventListener('maintenance-mode-active', handleMaintenanceActive)
    }
  }, [])

  // 🚧 OVERRIDE THE VIEWPORT: If the system drops a maintenance flag, show ONLY the splash page
  if (isMaintenance) {
    return <MaintenancePage />
  }

  return (
    <Routes>
      <Route path="/" element={<RoleLanding />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/maintenance" element={<MaintenancePage />} />
      
      {/* 🌟 OPEN PATHWAY ROUTE VIEWS (Unauthenticated access maps) */}
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      
      {/* AUTHENTICATED CONTAINER BOUNDARY */}
      <Route element={<RequireAuth />}>
        <Route path="/dashboard" element={<DashboardWorkspaceLayout />}>
          <Route index element={<SuperadminAnalyticsPage />} />
        </Route>

        {/* CHEF SPACE SUB-ROUTES MAP */}
        <Route element={<RequireRole role="chef" />}>
          <Route path="/chef" element={<ChefLayout />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<ChefDashboard />} />
            <Route path="profile" element={<ProfileView />} />
            
            {/* ➕ Added security tracking sub-path route */}
            <Route path="security" element={<SecurityView />} />
            
            <Route
              path="menu-cycle"
              element={
                <ChefMenuCycle
                  showEstimatedCostColumns
                  showIngredientCostColumns
                  showIngredientVendorColumn
                />
              }
            />
            <Route
              path="menu-production-drafts"
              element={<ChefMenuProductionDrafts />}
            />
            <Route path="recipe-calculator" element={<RecipeCalculator />} />
            <Route path="menu-bank" element={<ChefMenuBank />} />
            <Route path="recipe-drafts" element={<ChefRecipeDrafts />} />
            <Route
              path="menu-create"
              element={
                <ChefCreateMenu
                  enableIngredientUomConversion
                  lockSrUomToRawMaterial
                />
              }
            />
            <Route
              path="raw-material"
              element={<Navigate to="/chef/raw-material/data" replace />}
            />
            <Route path="raw-material/add" element={<ChefAddRawMaterial />} />
            <Route path="raw-material/data" element={<ChefRawMaterial />} />
            <Route path="store-request" element={<ChefStoreRequest />} />
          </Route>
        </Route>

        {/* UNIT MANAGER SPACE SUB-ROUTES MAP */}
        <Route element={<RequireRole role="finance-controller" />}>
          <Route path="/finance-controller" element={<FinanceControllerLayout />}>
            <Route index element={<FinanceControllerPage />} />
            <Route path="menu-production-records" element={<UnitManagerMenuProductionRecordsPage includePending enableSiteSelection />} />
            <Route path="profile" element={<ProfileView />} />
            <Route path="security" element={<SecurityView />} />
          </Route>
        </Route>

        <Route element={<RequireRole role="unit-manager" />}>
          <Route path="/unit-manager" element={<UnitManagerLayout />}>
            <Route index element={<UnitManagerPage />} />
            <Route path="profile" element={<ProfileView />} />
            
            {/* ➕ Added security tracking sub-path route */}
            <Route path="security" element={<SecurityView />} />
            
            <Route
              path="menu-production-records"
              element={<UnitManagerMenuProductionRecordsPage />}
            />
            <Route path="recipe-data" element={<UnitManagerRecipeDataPage />} />
            <Route path="inventory/dashboard" element={<StorekeeperInventoryPage dashboard />} />
          </Route>
        </Route>

        <Route element={<RequireRole role="executive" />}>
          <Route path="/executive" element={<ExecutiveLayout />}>
            <Route
              index
              element={<Navigate to="menu-production-progress" replace />}
            />
            <Route
              path="menu-production-progress"
              element={
                <UnitManagerMenuProductionRecordsPage
                  includePending
                  enableSiteSelection
                  title="Menu Production Progress"
                />
              }
            />
            <Route
              path="recipe-data"
              element={
                <UnitManagerRecipeDataPage
                  showExport
                  enableSiteSelection
                />
              }
            />
            <Route path="profile" element={<ProfileView />} />
            <Route path="security" element={<SecurityView />} />
          </Route>
        </Route>

        <Route element={<RequireRole role="corporate-chef" />}>
          <Route path="/corporate-chef" element={<CorporateChefLayout />}>
            <Route
              index
              element={<SuperadminApprovalCentersPage corporateOnly />}
            />
            <Route path="profile" element={<ProfileView />} />
            <Route path="security" element={<SecurityView />} />
            <Route
              path="menu-create"
              element={
                <ChefCreateMenu
                  enableIngredientUomConversion
                  lockSrUomToRawMaterial
                />
              }
            />
            <Route path="recipe-drafts" element={<ChefRecipeDrafts />} />
            <Route path="recipe-data" element={<UnitManagerRecipeDataPage />} />
            <Route path="recipe-calculator" element={<RecipeCalculator />} />
          </Route>
        </Route>

        <Route element={<RequireRole role="admin-site" />}>
          <Route path="/admin-site" element={<AdminSiteLayout />}>
            <Route index element={<Navigate to="menu-productions" replace />} />
            <Route path="menu-productions" element={<AdminSiteMenuProductionPage />} />
            <Route path="menu-production-history" element={<AdminSiteMenuProductionHistoryPage />} />
            <Route path="profile" element={<ProfileView />} />
            <Route path="security" element={<SecurityView />} />
          </Route>
        </Route>

        {/* STOREKEEPER SPACE SUB-ROUTES MAP */}
        <Route element={<RequireRole role="storekeeper" />}>
          <Route path="/storekeeper" element={<StorekeeperLayout />}>
            <Route index element={<StorekeeperPage />} />
            <Route path="profile" element={<ProfileView />} />
            
            {/* ➕ Added security tracking sub-path route */}
            <Route path="security" element={<SecurityView />} />
            
            <Route path="history" element={<StorekeeperHistoryPage />} />
            <Route path="inventory" element={<StorekeeperInventoryPage />} />
            <Route path="inventory/dashboard" element={<StorekeeperInventoryPage dashboard />} />
            <Route path="inventory/receive-goods" element={<InventoryReceiveGoodsPage />} />
            <Route path="inventory/import-po" element={<InventoryImportPoPage />} />
            <Route path="inventory/po-history" element={<StorekeeperInventoryPage poHistory />} />
          </Route>
        </Route>

        {/* SUPERADMIN SPACE SUB-ROUTES MAP */}
        <Route element={<RequireRole role="superadmin" />}>
          <Route path="/superadmin" element={<SuperadminLayout />}>
            <Route path="eula" element={<SuperadminEulaPage />} />
            <Route index element={<SuperadminDashboardPage />} />
            <Route path="analytics" element={<SuperadminAnalyticsPage />} />
            <Route path="dashboard-access" element={<SuperadminDashboardAccessPage />} />
            <Route path="profile" element={<ProfileView />} />
            
            {/* ➕ Added security tracking sub-path route */}
            <Route path="security" element={<SecurityView />} />
            
            <Route path="users" element={<SuperadminUsersPage />} />
            <Route path="sites" element={<SuperadminSitesPage />} />
            <Route path="backup-configuration" element={<SuperadminRecipeBackupPage />} />
            <Route path="recipe-backup" element={<Navigate to="/superadmin/backup-configuration" replace />} />
            <Route path="clients" element={<SuperadminClientManagementPage />} />
            <Route path="unit-of-measures" element={<SuperadminUnitOfMeasuresPage />} />
            <Route path="menu-management" element={<SuperadminMenuManagementPage />} />
            <Route path="recipe-drafts" element={<ChefRecipeDrafts />} />
            <Route path="menu-create" element={<ChefCreateMenu enableIngredientUomConversion lockSrUomToRawMaterial showImport={false} />} />
            <Route path="menu-production-drafts" element={<ChefMenuProductionDrafts />} />
            <Route
              path="approval-centers"
              element={<SuperadminApprovalCentersPage />}
            />
            <Route
              path="admin-site-sales"
              element={<AdminSiteMenuProductionPage />}
            />
            <Route
              path="admin-site-history"
              element={<AdminSiteMenuProductionHistoryPage />}
            />
            <Route
              path="menu-production-progress"
              element={<Navigate to="/superadmin/store-request?view=progress" replace />}
            />
            <Route path="store-request" element={<SuperadminStoreRequestPage />} />
            <Route path="production-forecast" element={<SuperadminProductionForecastPage />} />
            <Route
              path="issuance-history"
              element={<Navigate to="/superadmin/store-request?view=history" replace />}
            />
            <Route path="inventory" element={<StorekeeperInventoryPage />} />
            <Route path="inventory/dashboard" element={<StorekeeperInventoryPage dashboard />} />
            <Route path="inventory/receive-goods" element={<InventoryReceiveGoodsPage />} />
            <Route path="inventory/import-po" element={<InventoryImportPoPage />} />
            <Route path="inventory/po-history" element={<StorekeeperInventoryPage poHistory />} />
            <Route path="audit-logs" element={<SuperadminAuditLogPage />} />
            <Route
              path="store-request-export"
              element={<SuperadminStoreRequestExportPage />}
            />
          </Route>
        </Route>

      </Route>
      
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

export default App
