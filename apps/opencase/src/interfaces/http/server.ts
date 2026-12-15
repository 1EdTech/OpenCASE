import express, { type RequestHandler } from 'express'
import cors from 'cors'
import { toNodeHandler } from 'better-auth/node'
import { makeAuthMiddleware, makeOptionalAuthMiddleware } from './middleware/auth.js'
import { registerV1p1Routes } from './http-public/v1p1/routes.js'
import { registerV1p0Routes } from './http-public/v1p0/routes.js'
import { registerManagementRoutes } from './http-management/routes.js'
import { type Container } from '../../wiring/container.js'

export function createServer (container: Container): express.Express {
  const app = express()

  // CORS middleware - allow all origins for development (restrict in production)
  app.use(cors({
    origin: true, // Allow all origins (for development) - restrict in production
    credentials: true, // Allow credentials (cookies, authorization headers)
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    // CASE pagination headers (REST binding §3.1) must be exposed for browser clients to read them
    exposedHeaders: ['X-Total-Count', 'Link']
  }))

  // Better Auth must be mounted before body parsers (consumes the raw request stream).
  app.all('/api/auth/*splat', toNodeHandler(container.auth))

  app.use(express.json({ limit: '50mb' }))
  app.use(express.urlencoded({ extended: true, limit: '50mb' }))

  // Service Discovery endpoints (no auth required - used for service discovery)
  app.get(
    '/ims/case/v1p1/discovery/imscasev1p1_openapi3_v1p0.json',
    container.controllers.v1p1.discovery.getOpenAPISpec as RequestHandler
  )

  app.get(
    '/ims/case/v1p0/discovery/imscasev1p0_openapi3_v1p0.json',
    container.controllers.v1p0.discovery.getOpenAPISpec as RequestHandler
  )

  // CASE Provider API — optional auth (frameworks marked public are readable without auth)
  const optionalAuthMiddleware = makeOptionalAuthMiddleware(container.jwtVerifier, container.authDirectory)
  app.use('/ims/case', optionalAuthMiddleware)

  // Public SSO login options (providerId / protocol / domain only — no secrets).
  // Registered on /management (Traefik already routes that to OpenCASE) *before*
  // the auth middleware so the unauthenticated login screen can list IdP buttons.
  // Do not use a /public/... path — Vite treats /public as its static asset root.
  app.get(
    '/management/tenants/:tenantId/sso/login-options',
    container.controllers.management.sso.listLoginOptions
  )

  // Management API — strict auth required (Bearer JWT or Better Auth session)
  const authMiddleware = makeAuthMiddleware(container.jwtVerifier, container.authDirectory)
  app.use('/management', authMiddleware)

  registerV1p1Routes(app, {
    cfPackagesController: container.controllers.v1p1.cfPackages,
    cfDocumentsController: container.controllers.v1p1.cfDocuments,
    getAllCFDocumentsController: container.controllers.v1p1.getAllCFDocuments,
    cfItemsController: container.controllers.v1p1.cfItems,
    cfAssociationsController: container.controllers.v1p1.cfAssociations,
    cfItemAssociationsController: container.controllers.v1p1.cfItemAssociations,
    cfRubricsController: container.controllers.v1p1.cfRubrics,
    cfSubjectsController: container.controllers.v1p1.cfSubjects,
    cfConceptsController: container.controllers.v1p1.cfConcepts,
    cfAssociationGroupingsController: container.controllers.v1p1.cfAssociationGroupings,
    cfItemTypesController: container.controllers.v1p1.cfItemTypes,
    cfLicensesController: container.controllers.v1p1.cfLicenses
  })

  registerV1p0Routes(app, {
    cfPackagesController: container.controllers.v1p0.cfPackages,
    cfDocumentsController: container.controllers.v1p0.cfDocuments,
    getAllCFDocumentsController: container.controllers.v1p0.getAllCFDocuments,
    cfItemsController: container.controllers.v1p0.cfItems,
    cfAssociationsController: container.controllers.v1p0.cfAssociations,
    cfItemAssociationsController: container.controllers.v1p0.cfItemAssociations,
    cfRubricsController: container.controllers.v1p0.cfRubrics,
    cfSubjectsController: container.controllers.v1p0.cfSubjects,
    cfConceptsController: container.controllers.v1p0.cfConcepts,
    cfAssociationGroupingsController: container.controllers.v1p0.cfAssociationGroupings,
    cfItemTypesController: container.controllers.v1p0.cfItemTypes,
    cfLicensesController: container.controllers.v1p0.cfLicenses
  })

  // Management routes (non-CASE-standard UPDATE/DELETE endpoints)
  registerManagementRoutes(app, {
    cfDocumentsController: container.controllers.management.cfDocuments,
    cfItemsController: container.controllers.management.cfItems,
    cfAssociationsController: container.controllers.management.cfAssociations,
    cfPackagesController: container.controllers.management.cfPackages,
    tenantsController: container.controllers.management.tenants,
    apiKeysController: container.controllers.management.apiKeys,
    membersController: container.controllers.management.members,
    ssoController: container.controllers.management.sso,
    cgeController: container.controllers.management.cge,
    store: container.store,
  })

  // simple health endpoint
  app.get('/health', (_req, res) => res.json({ status: 'ok' }))

  return app
}
