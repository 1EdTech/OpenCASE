import { loadConfig, type AppConfig } from '../infrastructure/config/Config.js'
import { logger } from '../infrastructure/logging/Logger.js'
import { OidcJwtVerifier } from '../infrastructure/auth/OidcJwtVerifier.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { FileFrameworkStore } from '../infrastructure/persistence/file/FileFrameworkStore.js'
import { FileCFPackageRepository } from '../infrastructure/persistence/file/FileCFPackageRepository.js'
import { CreateFramework } from '../application/case/endpoints/CreateFramework.js'
import { ImportFramework } from '../application/case/endpoints/ImportFramework.js'
import { ImportCgeCachedFramework } from '../application/cge/endpoints/ImportCgeCachedFramework.js'
import { SearchCachedFrameworkItems } from '../application/cge/endpoints/SearchCachedFrameworkItems.js'
import { GetCFPackage } from '../application/case/endpoints/GetCFPackage.js'
import { GetCFDocument } from '../application/case/endpoints/GetCFDocument.js'
import { GetAllCFDocuments } from '../application/case/endpoints/GetAllCFDocuments.js'
import { GetCFItem } from '../application/case/endpoints/GetCFItem.js'
import { GetCFAssociation } from '../application/case/endpoints/GetCFAssociation.js'
import { GetCFItemAssociations } from '../application/case/endpoints/GetCFItemAssociations.js'
import { GetCFRubric } from '../application/case/endpoints/GetCFRubric.js'
import { GetCFSubject } from '../application/case/endpoints/GetCFSubject.js'
import { GetCFConcept } from '../application/case/endpoints/GetCFConcept.js'
import { GetCFAssociationGrouping } from '../application/case/endpoints/GetCFAssociationGrouping.js'
import { GetCFItemType } from '../application/case/endpoints/GetCFItemType.js'
import { GetCFLicense } from '../application/case/endpoints/GetCFLicense.js'
import { UpdateCFDocument } from '../application/case/endpoints/UpdateCFDocument.js'
import { UpdateCFItem } from '../application/case/endpoints/UpdateCFItem.js'
import { UpdateCFAssociation } from '../application/case/endpoints/UpdateCFAssociation.js'
import { DeleteCFDocument } from '../application/case/endpoints/DeleteCFDocument.js'
import { RestoreFramework } from '../application/case/endpoints/RestoreFramework.js'
import { DeleteCFItem } from '../application/case/endpoints/DeleteCFItem.js'
import { LookupItemDocuments } from '../application/case/endpoints/LookupItemDocuments.js'
import { DeleteCFAssociation } from '../application/case/endpoints/DeleteCFAssociation.js'
import { CFPackagesControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFPackagesController.js'
import { CFDocumentsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFDocumentsController.js'
import { GetAllCFDocumentsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/GetAllCFDocumentsController.js'
import { CFItemsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFItemsController.js'
import { CFAssociationsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFAssociationsController.js'
import { CFItemAssociationsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFItemAssociationsController.js'
import { CFRubricsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFRubricsController.js'
import { CFSubjectsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFSubjectsController.js'
import { CFConceptsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFConceptsController.js'
import { CFAssociationGroupingsControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFAssociationGroupingsController.js'
import { CFItemTypesControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFItemTypesController.js'
import { CFLicensesControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/CFLicensesController.js'
import { DiscoveryControllerV1p0 } from '../interfaces/http/http-public/v1p0/controllers/DiscoveryController.js'
import { CFPackagesControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFPackagesController.js'
import { CFDocumentsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFDocumentsController.js'
import { GetAllCFDocumentsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/GetAllCFDocumentsController.js'
import { CFItemsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFItemsController.js'
import { CFAssociationsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFAssociationsController.js'
import { CFItemAssociationsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFItemAssociationsController.js'
import { CFRubricsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFRubricsController.js'
import { CFSubjectsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFSubjectsController.js'
import { CFConceptsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFConceptsController.js'
import { CFAssociationGroupingsControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFAssociationGroupingsController.js'
import { CFItemTypesControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFItemTypesController.js'
import { CFLicensesControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/CFLicensesController.js'
import { DiscoveryControllerV1p1 } from '../interfaces/http/http-public/v1p1/controllers/DiscoveryController.js'
import { CFDocumentsManagementController } from '../interfaces/http/http-management/controllers/CFDocumentsManagementController.js'
import { CFItemsManagementController } from '../interfaces/http/http-management/controllers/CFItemsManagementController.js'
import { CFAssociationsManagementController } from '../interfaces/http/http-management/controllers/CFAssociationsManagementController.js'
import { CFPackagesManagementController } from '../interfaces/http/http-management/controllers/CFPackagesManagementController.js'
import { TenantsManagementController } from '../interfaces/http/http-management/controllers/TenantsManagementController.js'
import { ApiKeysManagementController } from '../interfaces/http/http-management/controllers/ApiKeysManagementController.js'
import { MembersManagementController } from '../interfaces/http/http-management/controllers/MembersManagementController.js'
import { CgeManagementController } from '../interfaces/http/http-management/controllers/CgeManagementController.js'
import { ListFrameworks } from '../application/case/endpoints/ListFrameworks.js'
import { ListTenants } from '../application/case/endpoints/ListTenants.js'
import { CreateTenant } from '../application/case/endpoints/CreateTenant.js'
import { CaseApiClient } from '../infrastructure/http/CaseApiClient.js'
import { JsonSchemaValidator } from '../infrastructure/validation/JsonSchemaValidator.js'
import { createAuth } from '../infrastructure/auth/createAuth.js'
import { AuthDirectory } from '../infrastructure/auth/AuthDirectory.js'
import { SsoManagementController } from '../interfaces/http/http-management/controllers/SsoManagementController.js'
import { FileCgeCredentialsStore } from '../infrastructure/cge/FileCgeCredentialsStore.js'
import { CgeAuthClient } from '../infrastructure/cge/CgeAuthClient.js'
import { CgeApiClient } from '../infrastructure/cge/CgeApiClient.js'
import type { AuthInstance } from '../infrastructure/auth/createAuth.js'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export interface Container {
  config: AppConfig
  logger: typeof logger
  jwtVerifier: OidcJwtVerifier
  store: FileFrameworkStore
  auth: AuthInstance
  authDirectory: AuthDirectory
  controllers: {
    v1p0: {
      cfPackages: CFPackagesControllerV1p0
      cfDocuments: CFDocumentsControllerV1p0
      getAllCFDocuments: GetAllCFDocumentsControllerV1p0
      cfItems: CFItemsControllerV1p0
      cfAssociations: CFAssociationsControllerV1p0
      cfItemAssociations: CFItemAssociationsControllerV1p0
      cfRubrics: CFRubricsControllerV1p0
      cfSubjects: CFSubjectsControllerV1p0
      cfConcepts: CFConceptsControllerV1p0
      cfAssociationGroupings: CFAssociationGroupingsControllerV1p0
      cfItemTypes: CFItemTypesControllerV1p0
      cfLicenses: CFLicensesControllerV1p0
      discovery: DiscoveryControllerV1p0
    }
    v1p1: {
      cfPackages: CFPackagesControllerV1p1
      cfDocuments: CFDocumentsControllerV1p1
      getAllCFDocuments: GetAllCFDocumentsControllerV1p1
      cfItems: CFItemsControllerV1p1
      cfAssociations: CFAssociationsControllerV1p1
      cfItemAssociations: CFItemAssociationsControllerV1p1
      cfRubrics: CFRubricsControllerV1p1
      cfSubjects: CFSubjectsControllerV1p1
      cfConcepts: CFConceptsControllerV1p1
      cfAssociationGroupings: CFAssociationGroupingsControllerV1p1
      cfItemTypes: CFItemTypesControllerV1p1
      cfLicenses: CFLicensesControllerV1p1
      discovery: DiscoveryControllerV1p1
    }
    management: {
      cfDocuments: CFDocumentsManagementController
      cfItems: CFItemsManagementController
      cfAssociations: CFAssociationsManagementController
      cfPackages: CFPackagesManagementController
      tenants: TenantsManagementController
      apiKeys: ApiKeysManagementController
      members: MembersManagementController
      sso: SsoManagementController
      cge: CgeManagementController
    }
  }
}

export async function buildContainer (): Promise<Container> {
  const config = loadConfig()

  const jwtVerifier = new OidcJwtVerifier({
    issuerUrl: config.oidcIssuerUrl,
    audience: config.authCaseResource,
    jwksFetchUrl: config.oidcJwksFetchUrl ?? `${config.oidcIssuerUrl}/jwks`,
  })

  // Initialize CASE services
  const store = new FileFrameworkStore({ baseDataDir: config.caseDataDir })
  await store.loadAll()

  const pkgRepo = new FileCFPackageRepository(store)

  // Initialize HTTP client for fetching frameworks from endpoints
  const caseApiClient = new CaseApiClient({
    timeout: 30000 // 30 second timeout
  })

  // Initialize JSON schema validator and load CASE schemas
  const jsonSchemaValidator = new JsonSchemaValidator()
  try {
    // Try multiple paths to support both development and production builds
    const possiblePaths = [
      join(__dirname, '../../schemas'), // Development: src/wiring -> schemas
      join(__dirname, '../../../schemas'), // Production: dist/wiring -> schemas
      join(process.cwd(), 'schemas') // Fallback: project root
    ]
    
    let schemasDir: string | null = null
    for (const path of possiblePaths) {
      try {
        const testFile = join(path, 'case-v1p1-cfpackage.json')
        readFileSync(testFile, 'utf-8')
        schemasDir = path
        break
      } catch {
        // Try next path
      }
    }
    
    if (!schemasDir) {
      throw new Error('Could not find schemas directory')
    }
    
    // Use official schema for CASE v1p1 CFPackage (from 1EdTech)
    let officialSchemasDir: string | null = null
    for (const path of possiblePaths) {
      try {
        const testFile = join(path, 'official/case-v1p1-cfpackage.json')
        readFileSync(testFile, 'utf-8')
        officialSchemasDir = path
        break
      } catch {
        // Try next path
      }
    }
    
    // Use official schema for CASE v1p1 - it validates CFPackage format (CFDocument, CFItems, etc.)
    let cfPackageSchemaV1p1: any
    if (officialSchemasDir) {
      try {
        const officialSchemaPath = join(officialSchemasDir, 'official/case-v1p1-cfpackage.json')
        logger.info({ path: officialSchemaPath }, 'Loading official CASE v1p1 CFPackage schema')
        cfPackageSchemaV1p1 = JSON.parse(readFileSync(officialSchemaPath, 'utf-8'))
        logger.info('Using official CASE v1p1 CFPackage schema for validation')
      } catch (officialError: any) {
        logger.warn({ error: officialError.message }, 'Failed to load official schema, using custom schema')
        cfPackageSchemaV1p1 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p1-cfpackage.json'), 'utf-8'))
      }
    } else {
      logger.warn('Official schema directory not found, using custom schema')
      cfPackageSchemaV1p1 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p1-cfpackage.json'), 'utf-8'))
    }
    
    const cfDocumentSchemaV1p1 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p1-cfdocument.json'), 'utf-8'))
    const cfItemSchemaV1p1 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p1-cfitem.json'), 'utf-8'))
    const cfAssociationSchemaV1p1 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p1-cfassociation.json'), 'utf-8'))

    const cfPackageSchemaV1p0 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p0-cfpackage.json'), 'utf-8'))
    const cfDocumentSchemaV1p0 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p0-cfdocument.json'), 'utf-8'))
    const cfItemSchemaV1p0 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p0-cfitem.json'), 'utf-8'))
    const cfAssociationSchemaV1p0 = JSON.parse(readFileSync(join(schemasDir, 'case-v1p0-cfassociation.json'), 'utf-8'))
    
    try {
      // Register schemas one at a time to identify which one fails
      const schemasToRegister = [
        { name: 'case-v1p1-cfpackage', schema: cfPackageSchemaV1p1 },
        { name: 'case-v1p1-cfdocument', schema: cfDocumentSchemaV1p1 },
        { name: 'case-v1p1-cfitem', schema: cfItemSchemaV1p1 },
        { name: 'case-v1p1-cfassociation', schema: cfAssociationSchemaV1p1 },
        { name: 'case-v1p0-cfpackage', schema: cfPackageSchemaV1p0 },
        { name: 'case-v1p0-cfdocument', schema: cfDocumentSchemaV1p0 },
        { name: 'case-v1p0-cfitem', schema: cfItemSchemaV1p0 },
        { name: 'case-v1p0-cfassociation', schema: cfAssociationSchemaV1p0 }
      ]
      
      for (const { name, schema } of schemasToRegister) {
        try {
          jsonSchemaValidator.addSchema(name, schema)
          logger.debug({ schema: name }, 'Registered schema')
        } catch (addError: any) {
          logger.error({ 
            schema: name, 
            error: addError.message, 
            stack: addError.stack 
          }, `Failed to register schema '${name}'`)
          throw addError // Re-throw to stop registration
        }
      }
      
      logger.info({ 
        registeredSchemas: jsonSchemaValidator.getRegisteredSchemas() 
      }, 'Loaded CASE JSON schemas for validation')
    } catch (schemaError: any) {
      logger.error({ 
        error: schemaError.message, 
        stack: schemaError.stack,
        registeredSchemas: jsonSchemaValidator.getRegisteredSchemas(),
        attemptedSchemas: ['case-v1p1-cfpackage', 'case-v1p1-cfdocument', 'case-v1p1-cfitem', 'case-v1p1-cfassociation', 'case-v1p0-cfpackage', 'case-v1p0-cfdocument', 'case-v1p0-cfitem', 'case-v1p0-cfassociation']
      }, 'Failed to add schemas to validator')
      throw schemaError // Re-throw to be caught by outer catch
    }
  } catch (error: any) {
    logger.error({ 
      error: error.message, 
      stack: error.stack,
      registeredSchemas: jsonSchemaValidator.getRegisteredSchemas()
    }, 'Failed to load JSON schemas - validation will be skipped')
    // Don't throw - allow application to continue without validation
    // But log which schemas were successfully registered (if any)
  }

  const createFramework = new CreateFramework(pkgRepo, jsonSchemaValidator, store)
  const importFramework = new ImportFramework(pkgRepo, caseApiClient, jsonSchemaValidator)
  
  // Initialize CASE endpoints
  const getCFPackage = new GetCFPackage(pkgRepo, store)
  const getCFDocument = new GetCFDocument(pkgRepo, store)
  const getAllCFDocuments = new GetAllCFDocuments(store)
  const getCFItem = new GetCFItem(pkgRepo, store)
  const getCFAssociation = new GetCFAssociation(pkgRepo, store)
  const getCFItemAssociations = new GetCFItemAssociations(pkgRepo, store)
  const getCFRubric = new GetCFRubric(pkgRepo, store)
  const getCFSubject = new GetCFSubject(pkgRepo, store)
  const getCFConcept = new GetCFConcept(pkgRepo, store)
  const getCFAssociationGrouping = new GetCFAssociationGrouping(pkgRepo, store)
  const getCFItemType = new GetCFItemType(pkgRepo, store)
  const getCFLicense = new GetCFLicense(pkgRepo, store)

  // Initialize management commands
  const updateCFDocument = new UpdateCFDocument(pkgRepo, store, jsonSchemaValidator)
  const updateCFItem = new UpdateCFItem(pkgRepo, store, jsonSchemaValidator)
  const updateCFAssociation = new UpdateCFAssociation(pkgRepo, store, jsonSchemaValidator)
  const deleteCFDocument = new DeleteCFDocument(pkgRepo, store)
  const deleteCFItem = new DeleteCFItem(pkgRepo, store)
  const lookupItemDocuments = new LookupItemDocuments(store)
  const deleteCFAssociation = new DeleteCFAssociation(pkgRepo, store)

  const cfPackagesControllerV1p0 = new CFPackagesControllerV1p0(getCFPackage, store)
  const cfDocumentsControllerV1p0 = new CFDocumentsControllerV1p0(getCFDocument, store)
  const getAllCFDocumentsControllerV1p0 = new GetAllCFDocumentsControllerV1p0(getAllCFDocuments)
  const cfItemsControllerV1p0 = new CFItemsControllerV1p0(getCFItem, store)
  const cfAssociationsControllerV1p0 = new CFAssociationsControllerV1p0(getCFAssociation, store)
  const cfItemAssociationsControllerV1p0 = new CFItemAssociationsControllerV1p0(getCFItemAssociations, store)
  const cfRubricsControllerV1p0 = new CFRubricsControllerV1p0(getCFRubric, store)
  const cfSubjectsControllerV1p0 = new CFSubjectsControllerV1p0(getCFSubject, store)
  const cfConceptsControllerV1p0 = new CFConceptsControllerV1p0(getCFConcept, store)
  const cfAssociationGroupingsControllerV1p0 = new CFAssociationGroupingsControllerV1p0(getCFAssociationGrouping, store)
  const cfItemTypesControllerV1p0 = new CFItemTypesControllerV1p0(getCFItemType, store)
  const cfLicensesControllerV1p0 = new CFLicensesControllerV1p0(getCFLicense, store)
  const discoveryControllerV1p0 = new DiscoveryControllerV1p0()

  const cfPackagesControllerV1p1 = new CFPackagesControllerV1p1(getCFPackage, store)
  const cfDocumentsControllerV1p1 = new CFDocumentsControllerV1p1(getCFDocument, store)
  const getAllCFDocumentsControllerV1p1 = new GetAllCFDocumentsControllerV1p1(getAllCFDocuments)
  const cfItemsControllerV1p1 = new CFItemsControllerV1p1(getCFItem, store)
  const cfAssociationsControllerV1p1 = new CFAssociationsControllerV1p1(getCFAssociation, store)
  const cfItemAssociationsControllerV1p1 = new CFItemAssociationsControllerV1p1(getCFItemAssociations, store)
  const cfRubricsControllerV1p1 = new CFRubricsControllerV1p1(getCFRubric, store)
  const cfSubjectsControllerV1p1 = new CFSubjectsControllerV1p1(getCFSubject, store)
  const cfConceptsControllerV1p1 = new CFConceptsControllerV1p1(getCFConcept, store)
  const cfAssociationGroupingsControllerV1p1 = new CFAssociationGroupingsControllerV1p1(getCFAssociationGrouping, store)
  const cfItemTypesControllerV1p1 = new CFItemTypesControllerV1p1(getCFItemType, store)
  const cfLicensesControllerV1p1 = new CFLicensesControllerV1p1(getCFLicense, store)
  const discoveryControllerV1p1 = new DiscoveryControllerV1p1()
  
  // Initialize management commands
  const listFrameworks = new ListFrameworks(store)
  const listTenants = new ListTenants()

  // Better Auth (users, orgs/tenants, OAuth clients, SSO) — in-process, SQLite-backed
  let authDirectoryRef: AuthDirectory | null = null
  const auth = createAuth({
    baseURL: config.publicBaseUrl,
    secret: config.authSecret,
    databasePath: config.authDatabasePath,
    caseResource: config.authCaseResource,
    trustedOrigins: config.authTrustedOrigins,
    extraTrustedOrigins: async () => {
      // Must not touch auth.$context while Better Auth is still initializing
      // (bootstrap's first $context await would otherwise deadlock here).
      if (!authDirectoryRef?.isBootstrapped()) return []
      return await authDirectoryRef.listRegisteredSsoIssuerOrigins()
    },
    resolveMemberRole: async (userId, organizationId) => {
      if (!authDirectoryRef?.isBootstrapped()) return null
      return await authDirectoryRef.resolveMemberRole(userId, organizationId)
    },
    sendResetPassword: config.smtpHost
      ? async ({ to, url }) => {
          // Minimal SMTP via nodeless fetch to Mailpit HTTP API is not used;
          // log the reset URL in dev so Mailpit-less setups still work.
          logger.info({ to, url }, 'Password reset email (configure SMTP transport for production delivery)')
        }
      : undefined,
  })

  const authDirectory = new AuthDirectory(auth, {
    caseResource: config.authCaseResource,
    defaultTenantId: config.defaultTenantId,
    bootstrapSystemAdmin: config.authBootstrapSystemAdmin,
    systemAdminEmail: config.authSystemAdminEmail,
    systemAdminPassword: config.authSystemAdminPassword,
  })
  authDirectoryRef = authDirectory

  try {
    await authDirectory.bootstrap()
    logger.info('Auth bootstrap completed successfully')
  } catch (error: any) {
    logger.warn({ error: error?.message }, 'Auth bootstrap failed (continuing)')
  }

  const createTenant = new CreateTenant({
    provisionTenant: (tenantId) => authDirectory.provisionTenant(tenantId),
  })

  // Initialize management controllers
  const cfDocumentsManagementController = new CFDocumentsManagementController(
    updateCFDocument,
    deleteCFDocument
  )
  const cfItemsManagementController = new CFItemsManagementController(
    updateCFItem,
    deleteCFItem,
    lookupItemDocuments
  )
  const cfAssociationsManagementController = new CFAssociationsManagementController(
    updateCFAssociation,
    deleteCFAssociation
  )
  const restoreFramework = new RestoreFramework(store)
  const cfPackagesManagementController = new CFPackagesManagementController(
    createFramework,
    importFramework,
    listFrameworks,
    deleteCFDocument,
    restoreFramework
  )
  const tenantsManagementController = new TenantsManagementController(
    listTenants,
    createTenant,
    config.caseDataDir
  )

  const apiKeysManagementController = new ApiKeysManagementController(authDirectory)

  const membersManagementController = new MembersManagementController(authDirectory, {
    defaultTenantId: config.defaultTenantId,
  })

  const ssoManagementController = new SsoManagementController(authDirectory)

  const cgeCredentialsStore = new FileCgeCredentialsStore(
    config.caseDataDir,
    config.cgeCredentialsEncryptionKey
  )
  const cgeAuthClient = new CgeAuthClient()
  const cgeApiClient = new CgeApiClient(cgeAuthClient, cgeCredentialsStore, {
    apiBaseUrl: config.cgeApiBaseUrl,
    tokenUrl: config.cgeTokenUrl
  })
  const importCgeCachedFramework = new ImportCgeCachedFramework(cgeApiClient, importFramework, store)
  const searchCachedFrameworkItems = new SearchCachedFrameworkItems(store)
  const cgeManagementController = new CgeManagementController(
    cgeCredentialsStore,
    cgeApiClient,
    importFramework,
    importCgeCachedFramework,
    searchCachedFrameworkItems
  )

  return {
    config,
    logger,
    jwtVerifier,
    store,
    auth,
    authDirectory,
    controllers: {
      v1p0: {
        cfPackages: cfPackagesControllerV1p0,
        cfDocuments: cfDocumentsControllerV1p0,
        getAllCFDocuments: getAllCFDocumentsControllerV1p0,
        cfItems: cfItemsControllerV1p0,
        cfAssociations: cfAssociationsControllerV1p0,
        cfItemAssociations: cfItemAssociationsControllerV1p0,
        cfRubrics: cfRubricsControllerV1p0,
        cfSubjects: cfSubjectsControllerV1p0,
        cfConcepts: cfConceptsControllerV1p0,
        cfAssociationGroupings: cfAssociationGroupingsControllerV1p0,
        cfItemTypes: cfItemTypesControllerV1p0,
        cfLicenses: cfLicensesControllerV1p0,
        discovery: discoveryControllerV1p0
      },
      v1p1: {
        cfPackages: cfPackagesControllerV1p1,
        cfDocuments: cfDocumentsControllerV1p1,
        getAllCFDocuments: getAllCFDocumentsControllerV1p1,
        cfItems: cfItemsControllerV1p1,
        cfAssociations: cfAssociationsControllerV1p1,
        cfItemAssociations: cfItemAssociationsControllerV1p1,
        cfRubrics: cfRubricsControllerV1p1,
        cfSubjects: cfSubjectsControllerV1p1,
        cfConcepts: cfConceptsControllerV1p1,
        cfAssociationGroupings: cfAssociationGroupingsControllerV1p1,
        cfItemTypes: cfItemTypesControllerV1p1,
        cfLicenses: cfLicensesControllerV1p1,
        discovery: discoveryControllerV1p1
      },
      management: {
        cfDocuments: cfDocumentsManagementController,
        cfItems: cfItemsManagementController,
        cfAssociations: cfAssociationsManagementController,
        cfPackages: cfPackagesManagementController,
        tenants: tenantsManagementController,
        apiKeys: apiKeysManagementController,
        members: membersManagementController,
        sso: ssoManagementController,
        cge: cgeManagementController
      }
    }
  }
}
