import { useEffect } from 'react'
import { matchPath, useLocation } from 'react-router-dom'

const APP_NAME = 'SPICES'

type TitleMatcher = {
  path: string
  getPageTitle: (state: unknown) => string
}

type MenuCreateLocationState = {
  baseRecipe?: {
    id?: string
    name?: string
  }
}

const getMenuCreatePageTitle = (state: unknown) => {
  const baseRecipe = (state as MenuCreateLocationState | null)?.baseRecipe
  const recipeName = baseRecipe?.name?.trim()

  if (baseRecipe?.id) {
    return recipeName ? `Edit Recipe: ${recipeName}` : 'Edit Recipe'
  }

  return 'Create New Recipe'
}

const titleMatchers: TitleMatcher[] = [
  ...['storekeeper', 'superadmin'].map((role) => ({
    path: `/${role}/inventory/po-history`,
    getPageTitle: () => 'PO History',
  })),
  ...['storekeeper', 'superadmin', 'unit-manager'].map((role) => ({
    path: `/${role}/inventory/dashboard`,
    getPageTitle: () => 'Inventory Dashboard',
  })),
  {
    path: '/storekeeper/inventory/import-po',
    getPageTitle: () => 'Import PO',
  },
  {
    path: '/superadmin/inventory/import-po',
    getPageTitle: () => 'Import PO',
  },
  {
    path: '/dashboard',
    getPageTitle: () => 'Dashboard',
  },
  {
    path: '/login',
    getPageTitle: () => 'Login',
  },
  {
    path: '/maintenance',
    getPageTitle: () => 'Maintenance',
  },
  {
    path: '/forgot-password',
    getPageTitle: () => 'Forgot Password',
  },
  {
    path: '/reset-password',
    getPageTitle: () => 'Reset Password',
  },
  {
    path: '/chef',
    getPageTitle: () => 'Chef Workspace',
  },
  {
    path: '/chef/dashboard',
    getPageTitle: () => 'Quick View',
  },
  
  // ➕ Added Profile Tab Title configuration mapping for Chef Workspace
  {
    path: '/chef/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/chef/security',
    getPageTitle: () => 'Security & Password',
  },

  {
    path: '/chef/menu-cycle',
    getPageTitle: () => 'Menu Production',
  },
  {
    path: '/chef/menu-production-drafts',
    getPageTitle: () => 'Menu Production Drafts',
  },
  {
    path: '/chef/recipe-calculator',
    getPageTitle: () => 'Calculator Recipe',
  },
  {
    path: '/chef/menu-bank',
    getPageTitle: () => 'Recipe Data',
  },
  {
    path: '/chef/recipe-drafts',
    getPageTitle: () => 'Recipe Drafts',
  },
  {
    path: '/chef/menu-create',
    getPageTitle: getMenuCreatePageTitle,
  },
  {
    path: '/chef/raw-material',
    getPageTitle: () => 'Raw Material Data',
  },
  {
    path: '/chef/raw-material/add',
    getPageTitle: () => 'Add Raw Material',
  },
  {
    path: '/chef/raw-material/data',
    getPageTitle: () => 'Raw Material Data',
  },
  {
    path: '/chef/store-request',
    getPageTitle: () => 'Store Request',
  },
  {
    path: '/unit-manager',
    getPageTitle: () => 'Approval Center',
  },
  {
    path: '/finance-controller',
    getPageTitle: () => 'Approval Center',
  },
  {
    path: '/finance-controller/menu-production-records',
    getPageTitle: () => 'Menu Production Records',
  },
  {
    path: '/finance-controller/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/finance-controller/security',
    getPageTitle: () => 'Security & Password',
  },
  {
    path: '/corporate-chef',
    getPageTitle: () => 'Recipe Approval',
  },
  {
    path: '/corporate-chef/recipe-data',
    getPageTitle: () => 'Recipe Data',
  },
  {
    path: '/corporate-chef/recipe-calculator',
    getPageTitle: () => 'Calculator Recipe',
  },
  {
    path: '/corporate-chef/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/corporate-chef/security',
    getPageTitle: () => 'Security & Password',
  },
  {
    path: '/corporate-chef/menu-create',
    getPageTitle: getMenuCreatePageTitle,
  },
  {
    path: '/corporate-chef/recipe-drafts',
    getPageTitle: () => 'Recipe Drafts',
  },

  // ➕ Added Profile Tab Title configuration mapping for Unit Manager Workspace
  {
    path: '/unit-manager/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/unit-manager/security',
    getPageTitle: () => 'Security & Password',
  },

  {
    path: '/unit-manager/menu-production-records',
    getPageTitle: () => 'Menu Production Records',
  },
  {
    path: '/unit-manager/recipe-data',
    getPageTitle: () => 'Recipe Data',
  },
  {
    path: '/executive',
    getPageTitle: () => 'Executive Workspace',
  },
  {
    path: '/executive/menu-production-progress',
    getPageTitle: () => 'Menu Production Progress',
  },
  {
    path: '/executive/recipe-data',
    getPageTitle: () => 'Recipe Data',
  },
  {
    path: '/executive/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/executive/security',
    getPageTitle: () => 'Security & Password',
  },
  {
    path: '/storekeeper',
    getPageTitle: () => 'Quick View',
  },

  // ➕ Added Profile Tab Title configuration mapping for Storekeeper Workspace
  {
    path: '/storekeeper/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/storekeeper/security',
    getPageTitle: () => 'Security & Password',
  },

  {
    path: '/storekeeper/history',
    getPageTitle: () => 'Issuance History',
  },
  {
    path: '/storekeeper/inventory',
    getPageTitle: () => 'List of Inventory',
  },
  {
    path: '/storekeeper/inventory/receive-goods',
    getPageTitle: () => 'Receive goods',
  },
  {
    path: '/admin-site/menu-production-history',
    getPageTitle: () => 'Menu Production History',
  },
  {
    path: '/admin-site',
    getPageTitle: () => 'Admin Site Workspace',
  },
  {
    path: '/admin-site/menu-productions',
    getPageTitle: () => 'Menu Production Sales Input',
  },
  {
    path: '/admin-site/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/admin-site/security',
    getPageTitle: () => 'Security & Password',
  },
  {
    path: '/superadmin',
    getPageTitle: () => 'Quick View',
  },

  // ➕ Added Profile Tab Title configuration mapping for Global Superadmin Workspace
  {
    path: '/superadmin/profile',
    getPageTitle: () => 'My Profile',
  },
  {
    path: '/superadmin/security',
    getPageTitle: () => 'Security & Password',
  },

  {
    path: '/superadmin/analytics',
    getPageTitle: () => 'Dashboard',
  },
  {
    path: '/superadmin/dashboard-access',
    getPageTitle: () => 'Dashboard Access',
  },
  {
    path: '/superadmin/users',
    getPageTitle: () => 'User Management',
  },
  {
    path: '/superadmin/sites',
    getPageTitle: () => 'Site Management',
  },
  {
    path: '/superadmin/clients',
    getPageTitle: () => 'Client Management',
  },
  {
    path: '/superadmin/unit-of-measures',
    getPageTitle: () => 'UOM Management',
  },
  {
    path: '/superadmin/menu-management',
    getPageTitle: () => 'Menu Management',
  },
  {
    path: '/superadmin/menu-create',
    getPageTitle: getMenuCreatePageTitle,
  },
  {
    path: '/superadmin/recipe-drafts',
    getPageTitle: () => 'Recipe Drafts',
  },
  {
    path: '/superadmin/menu-production-drafts',
    getPageTitle: () => 'Menu Production Drafts',
  },
  {
    path: '/superadmin/production-forecast',
    getPageTitle: () => 'Production Forecast',
  },
  {
    path: '/superadmin/approval-centers',
    getPageTitle: () => 'Approval Centers',
  },
  {
    path: '/superadmin/admin-site-sales',
    getPageTitle: () => 'Admin Site Sales Input',
  },
  {
    path: '/superadmin/admin-site-history',
    getPageTitle: () => 'Admin Site Production History',
  },
  {
    path: '/superadmin/menu-production-progress',
    getPageTitle: () => 'Menu Production Progress',
  },
  {
    path: '/superadmin/store-request',
    getPageTitle: () => 'Store Request Operations',
  },
  {
    path: '/superadmin/issuance-history',
    getPageTitle: () => 'Issuance History',
  },
  {
    path: '/superadmin/inventory',
    getPageTitle: () => 'List of Inventory',
  },
  {
    path: '/superadmin/inventory/receive-goods',
    getPageTitle: () => 'Receive goods',
  },
  {
    path: '/superadmin/store-request-export',
    getPageTitle: () => 'Store Request Export',
  },
  {
    path: '/superadmin/backup-configuration',
    getPageTitle: () => 'Back Up Configuration',
  },
  {
    path: '/superadmin/recipe-backup',
    getPageTitle: () => 'Back Up Configuration',
  },
  {
    path: '/superadmin/audit-logs',
    getPageTitle: () => 'Audit Log',
  },
  {
    path: '/superadmin/eula',
    getPageTitle: () => 'EULA',
  },
]

const formatDocumentTitle = (pageTitle?: string) =>
  pageTitle ? `${pageTitle} | ${APP_NAME}` : APP_NAME

export const resolveDocumentTitle = (pathname: string, state: unknown, search = '') => {
  const currentPath = pathname.replace(/\/+$/, '')
  if (currentPath === '/superadmin/inventory' || currentPath === '/storekeeper/inventory') {
    const view = new URLSearchParams(search).get('view')
    const pageTitle = currentPath === '/superadmin/inventory' && view === 'configuration'
      ? 'Inventory Configuration'
      : view === 'movements' ? 'Stock Movement' : 'List of Inventory'
    return formatDocumentTitle(pageTitle)
  }
  if (pathname === '/') {
    return formatDocumentTitle()
  }

  const matchedRoute = titleMatchers.find(({ path }) =>
    matchPath({ path, end: true }, pathname),
  )

  if (!matchedRoute) {
    return formatDocumentTitle('Page Not Found')
  }

  return formatDocumentTitle(matchedRoute.getPageTitle(state))
}

export const useRouteDocumentTitle = () => {
  const location = useLocation()

  useEffect(() => {
    document.title = resolveDocumentTitle(location.pathname, location.state, location.search)
  }, [location.pathname, location.state, location.search])
}
