import RoleLayout from './RoleLayout'

const navItems = [
  {
    label: 'Quick View',
    to: '/superadmin',
    end: true,
    icon: (className: string) => (
      <i className={`bi bi-grid ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Dashboard',
    to: '/superadmin/analytics',
    icon: (className: string) => (
      <i className={`bi bi-graph-up-arrow ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Dashboard Access',
    to: '/superadmin/dashboard-access',
    icon: (className: string) => <i className={`bi bi-shield-lock ${className}`} aria-hidden="true" />,
  },
  {
    label: 'User Management',
    to: '/superadmin/users',
    icon: (className: string) => (
      <i className={`bi bi-people ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Site Management',
    to: '/superadmin/sites',
    icon: (className: string) => (
      <i className={`bi bi-building ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Client Management',
    to: '/superadmin/clients',
    icon: (className: string) => (
      <i className={`bi bi-person-vcard ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'UOM Management',
    to: '/superadmin/unit-of-measures',
    icon: (className: string) => (
      <i className={`bi bi-rulers ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Menu Management',
    to: '/superadmin/menu-management?tab=recipes',
    icon: (className: string) => (
      <i className={`bi bi-journal-text ${className}`} aria-hidden="true" />
    ),
    children: [
      {
        label: 'Menu Production',
        to: '/superadmin/menu-management?tab=menu-production',
        icon: (className: string) => (
          <i className={`bi bi-calendar2-week ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Calculator Recipe',
        to: '/superadmin/menu-management?tab=recipe-calculator',
        icon: (className: string) => (
          <i className={`bi bi-calculator ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Production Drafts',
        to: '/superadmin/menu-production-drafts',
        icon: (className: string) => (
          <i className={`bi bi-file-earmark-text ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Create New Recipe',
        to: '/superadmin/menu-management?tab=create-recipe',
        breadcrumbPaths: ['/superadmin/menu-create'],
        icon: (className: string) => (
          <i className={`bi bi-plus-circle ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Recipe Drafts',
        to: '/superadmin/recipe-drafts',
        icon: (className: string) => (
          <i className={`bi bi-file-earmark-text ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Recipe Data',
        to: '/superadmin/menu-management?tab=recipes',
        icon: (className: string) => (
          <i className={`bi bi-journal-text ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Raw Material Data',
        to: '/superadmin/menu-management?tab=raw-materials',
        icon: (className: string) => (
          <i className={`bi bi-box-seam ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'List of Nutrition',
        to: '/superadmin/menu-management?tab=nutrition',
        icon: (className: string) => <i className={`bi bi-heart-pulse ${className}`} aria-hidden="true" />,
      },
      {
        label: 'List of Allergen',
        to: '/superadmin/menu-management?tab=allergen',
        icon: (className: string) => <i className={`bi bi-exclamation-circle ${className}`} aria-hidden="true" />,
      },
      {
        label: 'Categories',
        to: '/superadmin/menu-management?tab=categories',
        icon: (className: string) => (
          <i className={`bi bi-tags ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Group By',
        to: '/superadmin/menu-management?tab=group-by',
        icon: (className: string) => (
          <i className={`bi bi-collection ${className}`} aria-hidden="true" />
        ),
      },
    ],
  },
  {
    label: 'Production Forecast',
    to: '/superadmin/production-forecast',
    icon: (className: string) => (
      <i className={`bi bi-calendar2-range ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Approval Centers',
    to: '/superadmin/approval-centers?section=recipes',
    icon: (className: string) => (
      <i className={`bi bi-shield-check ${className}`} aria-hidden="true" />
    ),
    children: [
      {
        label: 'Recipe Approval',
        to: '/superadmin/approval-centers?section=recipes',
        icon: (className: string) => (
          <i className={`bi bi-journal-check ${className}`} aria-hidden="true" />
        ),
      },
      {
        label: 'Menu Production Approval',
        to: '/superadmin/approval-centers?section=menu-productions',
        icon: (className: string) => (
          <i className={`bi bi-clipboard2-check ${className}`} aria-hidden="true" />
        ),
      },
    ],
  },
  {
    label: 'Admin Site Operations',
    to: '/superadmin/admin-site-sales',
    icon: (className: string) => (
      <i className={`bi bi-building-gear ${className}`} aria-hidden="true" />
    ),
    children: [
      {
        label: 'Sales Input',
        to: '/superadmin/admin-site-sales',
        icon: (className: string) => (
          <i className={`bi bi-cash-coin ${className}`} aria-hidden="true" />
        ),
        componentKey: 'ADMIN_SITE_MENU_PRODUCTION_SALES',
      },
      {
        label: 'Production History',
        to: '/superadmin/admin-site-history',
        icon: (className: string) => (
          <i className={`bi bi-clock-history ${className}`} aria-hidden="true" />
        ),
      },
    ],
  },
  {
    label: 'Store Request Operations',
    to: '/superadmin/store-request',
    icon: (className: string) => (
      <i className={`bi bi-clipboard-check ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Inventory Management',
    to: '/superadmin/inventory?view=stock',
    icon: (className: string) => (
      <i className={`bi bi-boxes ${className}`} aria-hidden="true" />
    ),
    children: [
      { label: 'Inventory Dashboard', to: '/superadmin/inventory/dashboard', icon: (className: string) => <i className={`bi bi-speedometer2 ${className}`} aria-hidden="true" /> },
      { label: 'List of Inventory', to: '/superadmin/inventory?view=stock', breadcrumbPaths: ['/superadmin/inventory/receive-goods', '/superadmin/inventory/import-po'], icon: (className: string) => <i className={`bi bi-box-seam ${className}`} aria-hidden="true" /> },
      { label: 'Stock Movement', to: '/superadmin/inventory?view=movements', icon: (className: string) => <i className={`bi bi-arrow-left-right ${className}`} aria-hidden="true" /> },
      { label: 'PO History', to: '/superadmin/inventory/po-history', icon: (className: string) => <i className={`bi bi-receipt ${className}`} aria-hidden="true" /> },
      { label: 'Inventory Configuration', to: '/superadmin/inventory?view=configuration', icon: (className: string) => <i className={`bi bi-gear ${className}`} aria-hidden="true" /> },
    ],
  },
  {
    label: 'Store Export',
    to: '/superadmin/store-request-export',
    icon: (className: string) => (
      <i className={`bi bi-box-arrow-down ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Audit Log',
    to: '/superadmin/audit-logs',
    icon: (className: string) => (
      <i className={`bi bi-shield-lock ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'EULA',
    to: '/superadmin/eula',
    icon: (className: string) => (
      <i className={`bi bi-file-earmark-text ${className}`} aria-hidden="true" />
    ),
  },
  {
    label: 'Backup Configuration',
    to: '/superadmin/backup-configuration',
    icon: (className: string) => <i className={`bi bi-envelope-arrow-up ${className}`} aria-hidden="true" />,
  },
]

const SuperadminLayout = () => {
  return (
    <RoleLayout
      workspaceLabel="Superadmin Workspace"
      defaultEmail="superadmin@example.com"
      navItems={navItems}
      showSite={false}
    />
  )
}

export default SuperadminLayout
