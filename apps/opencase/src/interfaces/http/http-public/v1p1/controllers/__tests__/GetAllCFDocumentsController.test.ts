import { Request, Response } from 'express'
import { GetAllCFDocumentsControllerV1p1 } from '../GetAllCFDocumentsController.js'
import { GetAllCFDocuments } from '../../../../../../application/case/endpoints/GetAllCFDocuments.js'
import { absolutizeCaseUris } from '../../utils/httpUtils.js'

describe('GetAllCFDocumentsControllerV1p1', () => {
  let controller: GetAllCFDocumentsControllerV1p1
  let mockGetAllCFDocuments: jest.Mocked<GetAllCFDocuments>
  let mockRequest: Partial<Request>
  let mockResponse: Partial<Response>
  let responseJson: jest.Mock
  let responseStatus: jest.Mock

  beforeEach(() => {
    mockGetAllCFDocuments = {
      execute: jest.fn()
    } as any

    controller = new GetAllCFDocumentsControllerV1p1(mockGetAllCFDocuments)

    responseJson = jest.fn()
    mockResponse = {
      setHeader: jest.fn(),
      end: jest.fn()
    } as any
    responseStatus = jest.fn().mockReturnValue(mockResponse as any)
    ;(mockResponse as any).status = responseStatus
    ;(mockResponse as any).json = responseJson

    mockRequest = {
      query: {},
      protocol: 'http',
      get: jest.fn().mockReturnValue('localhost'),
      header: jest.fn().mockReturnValue(undefined)
    }
  })

  describe('getAll', () => {
    it('should return CFDocumentSet when found', async () => {
      const result = {
        CFDocuments: [
          {
            identifier: 'doc-123',
            uri: '/ims/case/v1p1/CFDocuments/doc-123',
            creator: 'Test Creator',
            title: 'Test Document',
            lastChangeDateTime: '2024-01-01T00:00:00.000Z'
          }
        ],
        total: 1
      }

      mockGetAllCFDocuments.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'
      ;(mockRequest as any).isAuthenticated = true

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(mockGetAllCFDocuments.execute).toHaveBeenCalledWith({
        tenantId: 'test-tenant',
        caseVersion: '1.1',
        limit: undefined,
        offset: undefined,
        sort: undefined,
        orderBy: undefined,
        filter: undefined,
        fields: undefined,
        includeArchived: true
      })
      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith(absolutizeCaseUris({ CFDocuments: result.CFDocuments } as any, 'http://localhost'))
      expect(mockResponse.setHeader).toHaveBeenCalledWith('X-Total-Count', '1')
      expect(mockResponse.setHeader).not.toHaveBeenCalledWith('Link', expect.anything())
    })

    it('should handle query parameters', async () => {
      const result = {
        CFDocuments: [],
        total: 10
      }

      mockGetAllCFDocuments.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'
      ;(mockRequest as any).isAuthenticated = true
      mockRequest.query = {
        limit: '5',
        offset: '0',
        sort: 'title',
        orderBy: 'asc',
        filter: 'test',
        fields: 'title,identifier'
      }

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(mockGetAllCFDocuments.execute).toHaveBeenCalledWith({
        tenantId: 'test-tenant',
        caseVersion: '1.1',
        limit: 5,
        offset: 0,
        sort: 'title',
        orderBy: 'asc',
        filter: 'test',
        fields: ['title', 'identifier'],
        includeArchived: true
      })
      expect(responseStatus).toHaveBeenCalledWith(200)
    })

    it('should keep pagination metadata out of the body and send it as headers (CGE-19)', async () => {
      mockGetAllCFDocuments.execute.mockResolvedValue({ CFDocuments: [], total: 25 })
      ;(mockRequest as any).isAuthenticated = false
      ;(mockRequest as any).originalUrl = '/ims/case/v1p1/CFDocuments?limit=4&offset=1'
      mockRequest.query = { limit: '4', offset: '1' }

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(Object.keys(responseJson.mock.calls[0][0])).toEqual(['CFDocuments'])
      expect(mockResponse.setHeader).toHaveBeenCalledWith('X-Total-Count', '25')
      expect(mockResponse.setHeader).toHaveBeenCalledWith('Link', [
        '<http://localhost/ims/case/v1p1/CFDocuments?limit=4&offset=0>; rel="first"',
        '<http://localhost/ims/case/v1p1/CFDocuments?limit=4&offset=0>; rel="prev"',
        '<http://localhost/ims/case/v1p1/CFDocuments?limit=4&offset=5>; rel="next"',
        '<http://localhost/ims/case/v1p1/CFDocuments?limit=4&offset=21>; rel="last"'
      ].join(', '))
    })

    it('should exclude archived documents when includeArchived=false', async () => {
      mockGetAllCFDocuments.execute.mockResolvedValue({ CFDocuments: [], total: 0 })
      ;(mockRequest as any).tenantId = 'test-tenant'
      ;(mockRequest as any).isAuthenticated = true
      mockRequest.query = { includeArchived: 'false' }

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(mockGetAllCFDocuments.execute).toHaveBeenCalledWith(
        expect.objectContaining({ includeArchived: false })
      )
    })

    it('should return every document to unauthenticated requests', async () => {
      const result = {
        CFDocuments: [
          { identifier: 'doc-public', uri: '/ims/case/v1p1/CFDocuments/doc-public', title: 'Public', lastChangeDateTime: '2024-01-01T00:00:00.000Z' },
          { identifier: 'doc-private', uri: '/ims/case/v1p1/CFDocuments/doc-private', title: 'Private', lastChangeDateTime: '2024-01-01T00:00:00.000Z' }
        ],
        total: 2
      }
      mockGetAllCFDocuments.execute.mockResolvedValue(result)
      ;(mockRequest as any).isAuthenticated = false
      mockRequest.query = { limit: '10' }

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(mockGetAllCFDocuments.execute).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: undefined, includeArchived: true })
      )
      expect(responseStatus).toHaveBeenCalledWith(200)
      const body = responseJson.mock.calls[0][0]
      expect(body.CFDocuments.map((d: any) => d.identifier)).toEqual(['doc-public', 'doc-private'])
    })

    it('should strip extensions from the response when X-CASE-EDITOR header is absent', async () => {
      const result = {
        CFDocuments: [
          {
            identifier: 'doc-123',
            uri: '/ims/case/v1p1/CFDocuments/doc-123',
            title: 'Mirrored Document',
            lastChangeDateTime: '2024-01-01T00:00:00.000Z',
            extensions: { 'ext:opencase': { sourcePackageURI: 'https://example.org/ims/case/v1p1/CFPackages/abc' } }
          }
        ],
        total: 1
      }

      mockGetAllCFDocuments.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'
      ;(mockRequest as any).isAuthenticated = true

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      const body = responseJson.mock.calls[0][0]
      expect(body.CFDocuments[0]).not.toHaveProperty('extensions')
    })

    it('should strip only ext:opencase and keep other extensions when X-CASE-EDITOR header is absent', async () => {
      const result = {
        CFDocuments: [
          {
            identifier: 'doc-123',
            uri: '/ims/case/v1p1/CFDocuments/doc-123',
            title: 'Document With Custom Extensions',
            lastChangeDateTime: '2024-01-01T00:00:00.000Z',
            extensions: {
              'ext:opencase': { publicAccess: true },
              smartschoolId: 'ss-42'
            }
          }
        ],
        total: 1
      }

      mockGetAllCFDocuments.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'
      ;(mockRequest as any).isAuthenticated = true

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      const body = responseJson.mock.calls[0][0]
      expect(body.CFDocuments[0].extensions).toEqual({ smartschoolId: 'ss-42' })
    })

    it('should keep extensions in the response when X-CASE-EDITOR header is present', async () => {
      const result = {
        CFDocuments: [
          {
            identifier: 'doc-123',
            uri: '/ims/case/v1p1/CFDocuments/doc-123',
            title: 'Mirrored Document',
            lastChangeDateTime: '2024-01-01T00:00:00.000Z',
            extensions: { 'ext:opencase': { sourcePackageURI: 'https://example.org/ims/case/v1p1/CFPackages/abc' } }
          }
        ],
        total: 1
      }

      mockGetAllCFDocuments.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'
      ;(mockRequest as any).isAuthenticated = true
      ;(mockRequest.header as jest.Mock).mockImplementation((name: string) =>
        name === 'X-CASE-EDITOR' ? 'true' : undefined
      )

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      const body = responseJson.mock.calls[0][0]
      expect(body.CFDocuments[0].extensions).toEqual({
        'ext:opencase': { sourcePackageURI: 'https://example.org/ims/case/v1p1/CFPackages/abc' }
      })
    })

    it('should return 400 for invalid limit', async () => {
      ;(mockRequest as any).tenantId = 'test-tenant'
      mockRequest.query = { limit: '-1' }

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(400)
      expect(responseJson).toHaveBeenCalledWith(
        expect.objectContaining({
          imsx_codeMajor: 'failure',
          imsx_severity: 'error'
        })
      )
    })

    it('should return 400 for invalid orderBy', async () => {
      ;(mockRequest as any).tenantId = 'test-tenant'
      mockRequest.query = { orderBy: 'invalid' }

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(400)
      expect(responseJson).toHaveBeenCalledWith(
        expect.objectContaining({
          imsx_codeMajor: 'failure',
          imsx_severity: 'error'
        })
      )
    })

    it('should handle errors', async () => {
      const error = new Error('Database error')
      mockGetAllCFDocuments.execute.mockRejectedValue(error)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getAll(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(500)
      expect(responseJson).toHaveBeenCalledWith(
        expect.objectContaining({
          imsx_codeMajor: 'failure',
          imsx_severity: 'error'
        })
      )
    })
  })
})













