import { Request, Response } from 'express'
import { CFItemAssociationsControllerV1p1 } from '../CFItemAssociationsController.js'
import { GetCFItemAssociations } from '../../../../../../application/case/endpoints/GetCFItemAssociations.js'
import { absolutizeCaseUris } from '../../utils/httpUtils.js'

describe('CFItemAssociationsControllerV1p1', () => {
  let controller: CFItemAssociationsControllerV1p1
  let mockGetCFItemAssociations: jest.Mocked<GetCFItemAssociations>
  let mockStore: any
  let mockRequest: Partial<Request>
  let mockResponse: Partial<Response>
  let responseJson: jest.Mock
  let responseStatus: jest.Mock

  beforeEach(() => {
    mockGetCFItemAssociations = {
      execute: jest.fn()
    } as any

    mockStore = {
      resolveItemGlobal: jest.fn().mockReturnValue({ tenantId: 'test-tenant', version: '1.1', docStorageKey: 'doc-123' }),
      isDocumentPublic: jest.fn().mockReturnValue(true),
    }
    controller = new CFItemAssociationsControllerV1p1(mockGetCFItemAssociations, mockStore)

    responseJson = jest.fn()
    mockResponse = {
      setHeader: jest.fn(),
      end: jest.fn()
    } as any
    responseStatus = jest.fn().mockReturnValue(mockResponse as any)
    ;(mockResponse as any).status = responseStatus
    ;(mockResponse as any).json = responseJson

    mockRequest = {
      params: { id: '550e8400-e29b-41d4-a716-446655440000' },
      query: {},
      protocol: 'http',
      get: jest.fn().mockReturnValue('localhost'),
      header: jest.fn().mockReturnValue(undefined)
    }
  })

  describe('getById', () => {
    it('should return CFAssociationSet when found', async () => {
      const result = {
        CFItem: {
          identifier: '550e8400-e29b-41d4-a716-446655440000',
          fullStatement: 'Test Item',
          uri: '/ims/case/v1p1/CFItems/550e8400-e29b-41d4-a716-446655440000'
        },
        CFAssociations: [
          {
            identifier: 'assoc-123',
            uri: '/ims/case/v1p1/CFAssociations/assoc-123',
            associationType: 'isChildOf',
            originNodeURI: {
              title: 'Origin',
              identifier: 'item-1',
              uri: '/ims/case/v1p1/CFItems/item-1'
            },
            destinationNodeURI: {
              title: 'Destination',
              identifier: 'item-2',
              uri: '/ims/case/v1p1/CFItems/item-2'
            },
            lastChangeDateTime: '2024-01-01T00:00:00.000Z'
          }
        ]
      }

      mockGetCFItemAssociations.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(mockGetCFItemAssociations.execute).toHaveBeenCalledWith({
        tenantId: 'test-tenant',
        caseVersion: '1.1',
        sourcedId: '550e8400-e29b-41d4-a716-446655440000'
      })
      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith(absolutizeCaseUris(result as any, 'http://localhost'))
    })

    it('should send X-Total-Count and Link headers for a paginated request', async () => {
      const assoc = (i: number) => ({ identifier: `assoc-${i}`, uri: `/ims/case/v1p1/CFAssociations/assoc-${i}`, associationType: 'isChildOf' })
      mockGetCFItemAssociations.execute.mockResolvedValue({
        CFItem: { identifier: '550e8400-e29b-41d4-a716-446655440000' },
        CFAssociations: [assoc(0), assoc(1), assoc(2)]
      } as any)
      ;(mockRequest as any).originalUrl = '/ims/case/v1p1/CFItemAssociations/550e8400-e29b-41d4-a716-446655440000?limit=2'
      mockRequest.query = { limit: '2' }

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson.mock.calls[0][0].CFAssociations).toHaveLength(2)
      expect(mockResponse.setHeader).toHaveBeenCalledWith('X-Total-Count', '3')
      expect(mockResponse.setHeader).toHaveBeenCalledWith('Link', expect.stringContaining('offset=2>; rel="next"'))
    })

        it('should return 404 when item is not found', async () => {
      mockStore.resolveItemGlobal.mockReturnValue(null)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(404)
      expect(responseJson).toHaveBeenCalledWith(
        expect.objectContaining({
          imsx_codeMajor: 'failure',
          imsx_severity: 'error'
        })
      )
    })

    it('should return 404 for invalid UUID', async () => {
      mockRequest.params = { id: 'invalid-uuid' }
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(404)
    })

    it('should handle errors', async () => {
      const error = new Error('Database error')
      mockGetCFItemAssociations.execute.mockRejectedValue(error)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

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













