import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class ListRawMaterialsQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  catalog?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(['name-wildcard'])
  searchMode?: 'name-wildcard';

  @IsOptional()
  @IsIn(['with', 'without'])
  conversionStatus?: 'with' | 'without';

  @IsOptional()
  @IsIn(['with', 'without'])
  priceStatus?: 'with' | 'without';

  @IsOptional()
  @IsIn(['newest', 'name-asc', 'name-desc'])
  sort?: 'newest' | 'name-asc' | 'name-desc';

  @IsOptional()
  @IsString()
  site?: string;
}
