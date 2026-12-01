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
  @IsString()
  site?: string;
}
