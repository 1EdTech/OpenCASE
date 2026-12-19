import { Request, Response } from 'express'
import { CFAssociationGroupingsControllerV1p1 } from '../CFAssociationGroupingsController.js'
import { GetCFAssociationGrouping } from '../../../../../../application/case/endpoints/GetCFAssociationGrouping.js'
import { absolutizeCaseUris } from '../../utils/httpUtils.js'

describe('CFAssociationGroupingsControllerV1p1', () => {
  let controller: CFAssociationGroupingsControllerV1p1
  let mockGetCFAssociationGrouping: jest.Mocked<GetCFAssociationGrouping>
  let mockStore: any
  let mockRequest: Partial<Request>
  let mockResponse: Partial<Response>
  let responseJson: jest.Mock
  let responseStatus: jest.Mock

  beforeEach(() => {
    mockGetCFAssociationGrouping = {
      execute: jest.fn()
    } as any

    mockStore = {
      resolveDefinitionGlobal: jest.fn().mockReturnValue({ tenantId: 'test-tenant', version: '1.1', entry: {} })
    }
    controller = new CFAssociationGroupingsControllerV1p1(mockGetCFAssociationGrouping, mockStore)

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
    it('should return CFAssociationGrouping when found', async () => {
      const result = {
        identifier: 'grouping-123',
        uri: '/ims/case/v1p1/CFAssociationGroupings/grouping-123',
        title: 'Test Grouping',
        lastChangeDateTime: '2024-01-01T00:00:00.000Z'
      }

      mockGetCFAssociationGrouping.execute.mockResolvedValue(result)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(mockGetCFAssociationGrouping.execute).toHaveBeenCalledWith({
        tenantId: 'test-tenant',
        caseVersion: '1.1',
        sourcedId: '550e8400-e29b-41d4-a716-446655440000'
      })
      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith(absolutizeCaseUris(result as any, 'http://localhost'))
    })

    it('should return 404 when grouping is not found', async () => {
      mockStore.resolveDefinitionGlobal.mockReturnValue(null)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(404)
    })

    it('should return 404 for invalid UUID', async () => {
      mockRequest.params = { id: 'invalid-uuid' }
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(404)
    })

    it('should handle errors', async () => {
      const error = new Error('Database error')
      mockGetCFAssociationGrouping.execute.mockRejectedValue(error)
      ;(mockRequest as any).tenantId = 'test-tenant'

      await controller.getById(mockRequest as Request, mockResponse as Response)

      expect(responseStatus).toHaveBeenCalledWith(500)
    })
  })
})













